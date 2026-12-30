"""House analysis of a listing (the house page and the 3D house view).

GET  /api/listings/{id}/location  walks, paths and the house indices from the exact address (local datasets only,
                                  cached in listing_location), the free station estimate to your points, the zone's
                                  indices for comparison and insight lines. No API calls.
POST /api/listings/{id}/transit   exact ResRobot itineraries to your points and to the nearest target of each
                                  service set ("Compute transit routes"); `dry=true` only counts the calls.
POST /api/listings/{id}/transit/later  the departures after the last one kept of one computed route: one ResRobot call.
"""
from __future__ import annotations

import asyncio
from typing import Any

import httpx
from fastapi import APIRouter, Depends, HTTPException
from psycopg.types.json import Jsonb

from findhome.api.routers.zone import index_percentiles, stored_zone_indices
from findhome.api.state import bundle, registry
from findhome.config.timegrid import Slot, parse_hhmm
from findhome.core.db import get_conn
from findhome.db import repo
from findhome.domain.commute import resolve_point_coords
from findhome.domain.connectivity import aggregate, inputs_hash
from findhome.domain.probe import (
    Destination,
    _cache_get,
    later_departures,
    point_destinations,
    single_departure_trips,
    trip_key,
    trips_to,
    uncached_trips,
)
from findhome.geo.store import load_zones
from findhome.providers.base import LatLon, ProviderError
from findhome.service_places import FRESH_SQL, corrections_for
from findhome.zone import analysis as za
from findhome.zone import house as zh

router = APIRouter(prefix="/api/listings", tags=["house analysis"])


async def _listing_with_coords(conn, short_id: str) -> dict:
    L = await repo.get_listing(conn, short_id)
    if L.get("lat") is None or L.get("lon") is None:
        raise HTTPException(409, "the listing has no coordinates yet (recompute scores to geocode its address)")
    return L


async def house_payload(conn, b, L: dict) -> dict[str, Any]:
    """The cached house analysis of a listing, computed (a few seconds) and stored when missing, or when it does not
    match your exclusions and choices any more (service_places.py)."""
    zones = load_zones()
    if zones is None:
        raise HTTPException(409, "zones not built yet: run `findhome geo fetch zones`")
    lat, lon = float(L["lat"]), float(L["lon"])
    ver = zh.version(b, lat, lon)
    row = await (await conn.execute(f"SELECT payload FROM listing_location ll WHERE listing_id = %s AND version = %s "
                                    f"AND {FRESH_SQL}", (L["id"], ver))).fetchone()
    if row:
        return {**row["payload"], "cached": True}
    excluded, choices = await corrections_for(conn, L["id"])
    try:
        payload = await asyncio.to_thread(zh.house_analysis, b, zones, lat, lon, excluded, choices)
    except zh.OutsideZones as exc:
        raise HTTPException(409, str(exc)) from exc
    except za.MissingData as exc:
        raise HTTPException(409, str(exc)) from exc
    await conn.execute("DELETE FROM listing_location WHERE listing_id = %s", (L["id"],))
    await conn.execute("""INSERT INTO listing_location (listing_id, version, payload) VALUES (%s, %s, %s)
                          ON CONFLICT (listing_id, version) DO UPDATE SET payload = excluded.payload, computed_at = now()""",
                       (L["id"], ver, Jsonb(payload)))
    return {**payload, "cached": False}


async def _station_estimates(conn, b, house: dict[str, Any], labels: dict[str, str]) -> list[dict[str, Any]]:
    """The free estimate per point (walk to a station + its stored minutes, else the zone's row): two targeted reads."""
    ih = inputs_hash(b)
    keys = list(house.get("station_walks") or {})
    st_rows = await (await conn.execute(
        """SELECT station_key, point_id, direction, day_type, window_label, window_weight, minutes FROM centroid_commute
           WHERE inputs_hash = %s AND station_key = ANY(%s) AND minutes IS NOT NULL""", (ih, keys))).fetchall() if keys else []
    zrows = await (await conn.execute(
        """SELECT zone_id, point_id, direction, day_type, window_label, window_weight, minutes FROM zone_commute
           WHERE inputs_hash = %s AND zone_id = %s AND minutes IS NOT NULL""", (ih, house["zone"]["id"]))).fetchall()
    return zh.estimates(house.get("station_walks") or {}, st_rows, zrows, labels)


async def _house_trip_minutes(conn, b, L: dict, coords: dict[str, LatLon]) -> dict[str, float]:
    """Per point, the minutes of a cached ResRobot itinerary from this home (Compute transit routes), no call."""
    origin = LatLon(float(L["lat"]), float(L["lon"]))
    keys = {d.id: trip_key(origin, d) for d in point_destinations(b, coords)}
    hits = await _cache_get(conn, list(keys.values()))
    return {pid: float(hits[k]["minutes"]) for pid, k in keys.items() if k in hits and hits[k].get("minutes") is not None}


async def house_scores_for(conn, b, L: dict, house: dict[str, Any], coords: dict[str, LatLon] | None = None,
                           est: list[dict[str, Any]] | None = None) -> dict[str, Any]:
    """The home's transport (with reach), services and combined scores from cached data only, stored in the
    listing_location payload under `scores` (the list and the main score read them from there)."""
    reg = registry()
    if coords is None:
        coords = await resolve_point_coords(conn, reg, b.locations.points, int(b.providers.cache.get("geocode_ttl_days", 365)))
    labels = {p.id: p.label for p in b.locations.points if p.enabled and p.trips}
    if est is None:
        est = await _station_estimates(conn, b, house, labels)
    picked = zh.pick_minutes(await _house_trip_minutes(conn, b, L, coords), est)   # never the Commute card
    weights = {p.id: b.locations.effective_weight(p) for p in b.locations.points}
    cfg = zh.reach_cfg(b)
    sc = zh.house_scores(house, zh.reach(picked, labels, weights, cfg), cfg, (b.zone.combined or {}).get("parts"))
    await conn.execute("UPDATE listing_location SET payload = jsonb_set(payload, '{scores}', %s) WHERE listing_id = %s",
                       (Jsonb(sc), L["id"]))
    return sc


@router.get("/{short_id}/location")
async def location(short_id: str, conn=Depends(get_conn)):
    b = bundle()
    L = await _listing_with_coords(conn, short_id)
    house = await house_payload(conn, b, L)
    zone_id = house["zone"]["id"]
    ih = inputs_hash(b)
    labels = {p.id: p.label for p in b.locations.points if p.enabled and p.trips}

    keys = list(house.get("station_walks") or {})
    st_rows = await (await conn.execute(
        """SELECT station_key, point_id, direction, day_type, window_label, window_weight, minutes FROM centroid_commute
           WHERE inputs_hash = %s AND station_key = ANY(%s) AND minutes IS NOT NULL""", (ih, keys))).fetchall() if keys else []
    zc = await (await conn.execute(
        """SELECT zone_id, point_id, direction, day_type, window_label, window_weight, minutes, estimate FROM zone_commute
           WHERE inputs_hash = %s AND minutes IS NOT NULL""", (ih,))).fetchall()
    est = zh.estimates(house.get("station_walks") or {}, st_rows, [r for r in zc if r["zone_id"] == zone_id], labels)
    agg = aggregate(zc, b)
    all_zones: dict[str, list[float]] = {}
    for z in agg.values():
        for pid, m in z["by_point"].items():
            all_zones.setdefault(pid, []).append(m)
    zone_minutes = (agg.get(zone_id) or {}).get("by_point", {})
    coords = await resolve_point_coords(conn, registry(), b.locations.points,
                                        int(b.providers.cache.get("geocode_ttl_days", 365)))
    exact = await _house_trip_minutes(conn, b, L, coords)       # routes to your points, when computed

    zones = load_zones()
    zone_index: dict[str, Any] | None
    try:
        zi = await stored_zone_indices(conn, b, zones, zone_id)
        zone_index = {k: zi.get(k) for k in ("transport", "services", "combined", "services_detail", "derivation",
                                              "density", "choice_within_min", "measured")}
        zone_index["percentiles"] = await index_percentiles(conn, b, zone_id)
    except za.MissingData:
        zone_index = None
    scores = await house_scores_for(conn, b, L, house, coords, est=est)
    from findhome.routes_exact import min_score

    total = await (await conn.execute("SELECT total FROM scores WHERE listing_id = %s AND config_hash = %s",
                                      (L["id"], b.config_hash))).fetchone()
    threshold = min_score(b)
    routes = {"min_score": threshold, "score": None if not total or total["total"] is None else float(total["total"]),
              "due": bool(total and total["total"] is not None and float(total["total"]) >= threshold
                          and scores.get("estimated"))}
    return {**house, "listing": {"short_id": L["short_id"], "lat": float(L["lat"]), "lon": float(L["lon"])},
            "scores": scores, "estimates": est, "zone_index": zone_index, "routes": routes,
            "insights": zh.insights(house, (zone_index or {}).get("services_detail"), est, zone_minutes, all_zones,
                                    exact)}


def _service_destinations(b, house: dict[str, Any]) -> list[Destination]:
    """The place walked to of each service set (from the cached walks: the nearest, or your choice), reached at the configured weekday time."""
    hc = zh.house_cfg(b)
    services = set(b.zone.indices.get("services", {}).get("sets", []))
    slot = Slot(parse_hhmm(str(hc.get("services_depart", "10:00"))), 1.0, "depart_at", "services")
    day = "weekday" if "weekday" in b.time_model.day_types else next(iter(b.time_model.day_types))
    out = []
    for sid, w in house["walks"].items():
        if sid not in services or not w.get("target_lonlat"):
            continue
        lon, lat = w["target_lonlat"]
        label = f"{house['set_labels'].get(sid, sid)} · {w['target']}" if w.get("target") else house["set_labels"].get(sid, sid)
        out.append(Destination(f"service:{sid}", label, "service", LatLon(lat, lon), "to_point", day, slot, sid))
    return out


async def _destinations(conn, b, reg, house: dict[str, Any], which: str) -> list[Destination]:
    """Where the home's itineraries go: your points, the place walked to of each service set, or both."""
    dests: list[Destination] = []
    if which in ("points", "all"):
        coords = await resolve_point_coords(conn, reg, b.locations.points, int(b.providers.cache.get("geocode_ttl_days", 365)))
        dests += point_destinations(b, coords)
    if which in ("services", "all"):
        dests += _service_destinations(b, house)
    return dests


WHICH = ("points", "services", "all")


@router.post("/{short_id}/transit")
async def transit(short_id: str, dry: bool = False, which: str = "all", refresh: bool = False, conn=Depends(get_conn)):
    """Itineraries from the house (ResRobot, cached per ~100 m cell for routing_ttl_days) to your points, to the
    nearest target of each service set, or both (`which`). With dry=true: the call count only (`calls`: not cached;
    `single`: cached with their own departure only). With refresh=true those single-departure ones are asked again,
    to get the other departures (they count in `calls`). Service rows say whether transit beats walking to the same
    target."""
    if which not in WHICH:
        raise HTTPException(422, f"which: one of {', '.join(WHICH)}")
    b, reg = bundle(), registry()
    L = await _listing_with_coords(conn, short_id)
    house = await house_payload(conn, b, L)
    dests = await _destinations(conn, b, reg, house, which)
    origin = LatLon(float(L["lat"]), float(L["lon"]))
    missing = await uncached_trips(conn, origin, dests)
    single = await single_departure_trips(conn, origin, dests)
    calls = missing + (single if refresh else 0)
    summary = {"which": which, "destinations": len(dests), "calls": calls, "cached": len(dests) - calls, "single": single,
               "ttl_days": int(b.providers.cache.get("routing_ttl_days", 30)), "provider": "resrobot"}
    if dry:
        return summary
    trips = await trips_to(conn, reg, b, origin, dests, refresh_single=refresh)
    if which in ("points", "all"):                           # exact minutes replace the estimates: score again
        from findhome.rescore import score_listings

        await house_scores_for(conn, b, L, house)
        await score_listings(conn, [L["id"]], b)
    for t in trips:
        if t["kind"] == "service":
            walk = house["walks"].get(t["category"], {}).get("minutes")
            t["walk_min"] = walk
            t["beats_walk"] = bool(t.get("minutes") is not None and walk is not None and t["minutes"] < walk)
    return {**summary, "trips": trips}


@router.post("/{short_id}/transit/later")
async def transit_later(short_id: str, trip: str, conn=Depends(get_conn)):
    """The next departures of one computed route (`trip`: a point's id, or service:<set>), after the last one kept.
    Always one ResRobot call. Answers the route's departures (`options`, `chosen`, `departures`) and how many were
    `added`: 0 when ResRobot has none later."""
    b, reg = bundle(), registry()
    L = await _listing_with_coords(conn, short_id)
    house = await house_payload(conn, b, L)
    dests = await _destinations(conn, b, reg, house, "services" if trip.startswith("service:") else "points")
    d = next((x for x in dests if x.id == trip), None)
    if d is None:
        raise HTTPException(404, f"no route {trip!r} from this home")
    if reg.resrobot is None:
        raise HTTPException(409, "resrobot: TRAFIKLAB_RESROBOT_KEY not set")
    try:
        found = await later_departures(conn, reg, b, LatLon(float(L["lat"]), float(L["lon"])), d)
    except (ProviderError, httpx.HTTPError) as exc:
        raise HTTPException(502, f"resrobot: {exc if isinstance(exc, ProviderError) else exc.__class__.__name__}") from exc
    if found is None:
        raise HTTPException(409, "this route is not computed (or is a walk): compute the transit routes first")
    it, added = found
    return {"point_id": trip, "added": added, "departures": it.get("departures"), "options": it.get("options"),
            "chosen": it.get("chosen")}
