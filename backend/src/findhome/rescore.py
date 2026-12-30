"""Scoring of stored listings, shared by the recompute endpoint, scans and jobs: geocode a listing without
coordinates (cached), read its cached house analysis, score it under the current config and save the score.

- `score_listings` re-scores only the listings a scan or job touched, from what is stored.
- `refresh_listings` brings them up to date first: coordinates when missing, the house analysis (walks and transit
  from the exact address, local data) for the ones passing the hard filters, then the score.
- `plan_refresh` / `refresh_rows` are the same steps over any set of rows, with counts for a dry run (Recompute)."""
from __future__ import annotations

import logging
from typing import Any

from findhome.api.state import bundle, registry
from findhome.db import repo
from findhome.domain.commute import resolve_point_coords
from findhome.domain.scoring import score_listing
from findhome.service_places import FRESH_SQL

log = logging.getLogger(__name__)
GEOCODE_PER_RECOMPUTE = 60          # Nominatim allows 1 req/s; cached answers are free
ANALYSIS_S = 1.5                    # a house analysis takes 1-2 s (local data)


async def ensure_coords(conn, reg, L: dict) -> dict:
    """Geocode a listing without coordinates from its address (cached) and store the result."""
    if L["lat"] is not None or not L.get("address_raw"):
        return L
    from findhome.providers.geocode import geocode

    hit = await geocode(conn, reg, L["address_raw"])
    if not hit:
        return L
    await conn.execute("UPDATE listings SET lat = %s, lon = %s, geocode_source = 'nominatim' WHERE id = %s",
                       (hit.lat, hit.lon, L["id"]))
    return {**L, "lat": hit.lat, "lon": hit.lon}


async def location_for(conn, b, L: dict, coords=None) -> dict | None:
    """The listing's house scores (transport with reach, services) and its zone's services index, for the
    transport / services / neighbourhood groups. Cached data only, no provider call: the house analysis must exist
    (open the listing or `findhome listings location --all`); the reach is refreshed from the caches here."""
    if L.get("lat") is None or L.get("lon") is None:
        return None
    from findhome.api.routers.house import house_scores_for
    from findhome.zone import analysis as za
    from findhome.zone.house import version as house_version

    row = await (await conn.execute(f"SELECT payload FROM listing_location ll WHERE listing_id = %s AND version = %s "
                                    f"AND {FRESH_SQL}",
                                    (L["id"], house_version(b, float(L["lat"]), float(L["lon"]))))).fetchone()
    if not row:
        from findhome.geo.store import load_zones, zone_at

        return {"outside": True} if zone_at(load_zones(), L["lat"], L["lon"]) is None else None
    pl = row["payload"]
    sc = await house_scores_for(conn, b, L, pl, coords)
    zi = await (await conn.execute("SELECT payload FROM zone_index WHERE zone_id = %s AND version = %s",
                                   (pl["zone"]["id"], za.version(b, za.index_sets(b))))).fetchone()
    w = sc["reach_cfg"]["weight"] if sc["reach"] is not None and sc["transport_access"] is not None else (1.0 if sc["reach"] is not None else 0.0)
    return {"services": sc["services"], "transport": sc["transport"], "transport_access": sc["transport_access"],
            "reach": sc["reach"], "reach_rows": sc["reach_rows"], "estimated": sc["estimated"],
            "reach_minutes": sc.get("reach_minutes") or {},
            "reach_weight": w, "reach_weight_access": round(1 - w, 3),
            "zone_services": (zi["payload"].get("services") if zi else None)}


async def score_rows(conn, b, rows: list[dict], progress: dict | None = None, geocode: bool = True) -> dict[str, int]:
    """Geocode up to GEOCODE_PER_RECOMPUTE listings without coordinates (unless `geocode` is off), then score every
    row."""
    scored = rejected = geocoded = 0
    reg = registry()
    coords = await resolve_point_coords(conn, reg, b.locations.points, int(b.providers.cache.get("geocode_ttl_days", 365)))
    for L in rows:
        if geocode and L["lat"] is None and L.get("address_raw") and geocoded < GEOCODE_PER_RECOMPUTE:
            geocoded += 1
            L = await ensure_coords(conn, reg, L)
        result = score_listing(b, L, await location_for(conn, b, L, coords))
        await repo.save_score(conn, L["id"], b.config_hash, result)
        scored += 1
        rejected += bool(result["rejected_by"])
        if progress is not None:
            progress["done"] = scored
    return {"scored": scored, "rejected": rejected, "geocoded": geocoded}



async def score_listings(conn, listing_ids: list[Any], b=None) -> dict[str, int]:
    """Re-score only these listings (ids) under the current config; archived ones are skipped."""
    ids = [i for i in dict.fromkeys(listing_ids) if i]
    if not ids:
        return {"scored": 0, "rejected": 0, "geocoded": 0}
    rows = await (await conn.execute("SELECT * FROM listings WHERE id = ANY(%s) AND status <> 'archived'",
                                     (ids,))).fetchall()
    return await score_rows(conn, b or bundle(), rows)


async def score_quietly(conn, listing_ids: list[Any], what: str) -> dict[str, int] | None:
    """score_listings for a caller whose own write must stand whatever scoring does: a pet status decides the
    `pet_status_exclude` hard filter, so every pet write scores its listings again at once."""
    ids = [i for i in dict.fromkeys(listing_ids) if i]
    if not ids:
        return None
    try:
        async with conn.transaction():
            rows = await (await conn.execute("SELECT * FROM listings WHERE id = ANY(%s) AND status <> 'archived'",
                                             (ids,))).fetchall()
            return await score_rows(conn, bundle(), rows, geocode=False)
    except Exception as exc:  # noqa: BLE001 - the data is stored; Recompute catches up
        log.warning("%s: scoring failed: %s", what, exc)
        return None


def passes(b, L: dict) -> bool:
    """Whether the listing passes the hard filters on its own data (no analysis needed: the reach filter only rejects
    with minutes, and minutes come from the analysis)."""
    return not score_listing(b, L, None)["rejected_by"]


async def _analysed(conn, b, rows: list[dict]) -> set:
    """The ids among `rows` whose house analysis exists for the current inputs, exclusions and choices."""
    from findhome.zone.house import version as house_version

    ids = [L["id"] for L in rows if L.get("lat") is not None and L.get("lon") is not None]
    if not ids:
        return set()
    have = {(r["listing_id"], r["version"]) for r in await (await conn.execute(
        f"SELECT listing_id, version FROM listing_location ll WHERE listing_id = ANY(%s) AND {FRESH_SQL}", (ids,))).fetchall()}
    return {L["id"] for L in rows if L.get("lat") is not None and L.get("lon") is not None
            and (L["id"], house_version(b, float(L["lat"]), float(L["lon"]))) in have}


async def plan_refresh(conn, b, rows: list[dict]) -> dict[str, Any]:
    """What refreshing these rows costs, without doing it: geocoder calls (capped), house analyses to compute (the
    passing listings without one, including those geocoded now), and the listings scored. Never a ResRobot call."""
    geo = [L for L in rows if L.get("lat") is None and L.get("address_raw")][:GEOCODE_PER_RECOMPUTE]
    done = await _analysed(conn, b, rows)
    analyse = [L for L in rows if L["id"] not in done and passes(b, L)
               and (L.get("lat") is not None or L in geo)]
    return {"listings": len(rows), "geocode": len(geo), "analyses": len(analyse),
            "seconds": round(len(analyse) * ANALYSIS_S), "resrobot": 0}


async def refresh_rows(conn, b, rows: list[dict], progress: dict | None = None, commit: bool = False,
                       analyse: bool = True) -> dict[str, int]:
    """Geocode (capped), compute the missing house analyses of the passing listings, then score every row.
    `progress` gets `phase`, `done`, `total`, `analysed`, `failed`; `commit` commits after each step (background
    runs, so the work survives a later failure). A listing whose analysis cannot be computed (outside every zone,
    missing data) is scored without it."""
    from findhome.api.routers.house import house_payload

    prog = progress if progress is not None else {}
    reg, todo = registry(), [i for i, L in enumerate(rows) if L.get("lat") is None and L.get("address_raw")]
    prog.update(phase="geocoding", total=min(len(todo), GEOCODE_PER_RECOMPUTE), done=0)
    geocoded = 0
    for i in todo[:GEOCODE_PER_RECOMPUTE]:
        rows[i] = await ensure_coords(conn, reg, rows[i])
        geocoded += 1
        prog["done"] = geocoded
    if commit:
        await conn.commit()
    analysed = failed = 0
    if analyse:
        done = await _analysed(conn, b, rows)
        missing = [L for L in rows if L.get("lat") is not None and L["id"] not in done and passes(b, L)]
        prog.update(phase="analysing", total=len(missing), done=0, analysed=0, failed=0)
        for L in missing:
            try:
                async with conn.transaction():          # a savepoint: a failed analysis leaves the rest intact
                    await house_payload(conn, b, L)
                analysed += 1
            except Exception as exc:  # noqa: BLE001 - outside every zone, missing data: score it without
                failed += 1
                log.info("house analysis of %s skipped: %s", L.get("short_id"), getattr(exc, "detail", exc))
            if commit:
                await conn.commit()
            prog.update(done=prog["done"] + 1, analysed=analysed, failed=failed)
    prog.update(phase="scoring", total=len(rows), done=0)
    res = await score_rows(conn, b, rows, prog, geocode=False)
    if commit:
        await conn.commit()
    return {**res, "geocoded": geocoded, "analysed": analysed, "failed": failed}


async def refresh_listings(conn, listing_ids: list[Any], analyse: bool = True, b=None) -> dict[str, int]:
    """Bring these listings (ids) up to date: coordinates, the house analysis of the passing ones, the score.
    Archived ones are skipped. Called after a details read, a scripted scan and exact routes."""
    ids = [i for i in dict.fromkeys(listing_ids) if i]
    if not ids:
        return {"scored": 0, "rejected": 0, "geocoded": 0, "analysed": 0, "failed": 0}
    rows = await (await conn.execute("SELECT * FROM listings WHERE id = ANY(%s) AND status <> 'archived'",
                                     (ids,))).fetchall()
    return await refresh_rows(conn, b or bundle(), rows, analyse=analyse)


async def refresh_quietly(conn, listing_ids: list[Any], what: str) -> dict[str, int] | None:
    """refresh_listings for a caller whose own write must stand whatever scoring does (a details read, a scan)."""
    try:
        async with conn.transaction():
            return await refresh_listings(conn, listing_ids)
    except Exception as exc:  # noqa: BLE001 - the data is stored; Recompute catches up
        log.warning("%s: refreshing scores failed: %s", what, exc)
        return None
