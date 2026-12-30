"""House analysis: one home measured from its exact address, with the zone engines and the zone index formulas.

From the address, on the street network (no API calls):
- per target set (grocery, pharmacy, gym, park, vet, rail, bus): the walk to the nearest target, its path, and how
  many targets are within the choice window;
- the house's transport, services and combined indices, from `indices()` fed with these values (coverage, a share
  of a zone's homes, has no meaning for one point and is left out);
- the walk to each of the zone's connectivity stations, for the station estimate of the trips to your points.

`estimates()` and `insights()` are pure helpers the API uses with stored rows. No database here.
"""
from __future__ import annotations

import hashlib
import json
from collections.abc import Collection, Mapping
from dataclasses import dataclass, field
from itertools import pairwise
from typing import Any

import networkx as nx
from shapely.geometry import Point

from findhome.config.loader import ConfigBundle
from findhome.geo.crs import point_metric, points_wgs84
from findhome.geo.store import ZoneSet, load_timetable
from findhome.zone.extent import Extent, neighbours
from findhome.zone.heatmap import SOURCE, ExtentGraph, HeatmapParams
from findhome.zone.network import EDGE_GEOM, EDGE_U, load_network
from findhome.zone.targets import Target

DEFAULT_SETS = ["grocery", "pharmacy", "gym", "park", "vet", "rail", "bus"]
NEARBY_MAX = {"rail": 15, "bus": 25}           # per set, on the house map; services: NEARBY_DEFAULT
NEARBY_DEFAULT = 40
PAYLOAD_VERSION = 4               # bump when the payload shape changes, so cached rows are recomputed


class OutsideZones(Exception):
    """The address is outside every zone (no network, no zone to compare with)."""


@dataclass
class Walk:
    set_id: str
    minutes: float | None                      # None: nothing within the cut-off
    metres: float | None
    target_name: str | None
    target_lonlat: tuple[float, float] | None
    path: list[list[float]]                    # WGS84 [lon, lat], house → target, for the map
    count_within: int                          # targets within choice.within_min
    nearby: list[dict[str, Any]] = field(default_factory=list)      # the targets within reach, nearest first (place())
    target_id: str | None = None               # the place walked to
    chosen: bool = False                       # that place is your choice, not simply the nearest
    excluded: list[dict[str, Any]] = field(default_factory=list)    # the places within reach you excluded
    by_category: list[dict[str, Any]] = field(default_factory=list)  # the nearest of each category of the set
    place_ids: list[str] = field(default_factory=list)              # every counted place within reach (nearby is capped)

    def as_dict(self) -> dict[str, Any]:
        return {"set": self.set_id, "minutes": self.minutes, "metres": self.metres, "target": self.target_name,
                "target_lonlat": self.target_lonlat, "path": self.path, "count_within": self.count_within,
                "nearby": self.nearby, "target_id": self.target_id, "chosen": self.chosen, "excluded": self.excluded,
                "by_category": self.by_category}


def house_cfg(bundle: ConfigBundle) -> dict[str, Any]:
    h = dict(bundle.zone.house or {})
    h.setdefault("cutoff_min", 30)
    h.setdefault("sets", DEFAULT_SETS)
    return h


def house_extent(zones: ZoneSet, x: float, y: float, reach_m: float) -> Extent:
    """The house's zone, and a circle of the walking reach around the address (the network and targets to load)."""
    z = zones.containing(Point(x, y))
    if z is None:
        raise OutsideZones("the address is outside every zone")
    here = Point(x, y)
    search = here.buffer(reach_m)
    kommuner = sorted({zones.zones[zones.order[int(i)]].kommun_code for i in zones.tree.query(search, predicate="intersects")})
    return Extent(z.id, (z.id,), here.buffer(1.0), search, tuple(kommuner))


def _edge_coords(eg: ExtentGraph, u: int, v: int) -> list[list[float]]:
    """The street geometry from node u to node v (EPSG:3006), reversed when the edge is stored v → u."""
    e = eg.net.edges[eg.g[u][v]["idx"]]
    coords = [list(c) for c in e[EDGE_GEOM]]
    return coords if e[EDGE_U] == u else coords[::-1]


def _places(found: list[tuple[float, Target]]) -> list[dict[str, Any]]:
    """What the payload keeps of targets within reach: (seconds, target) → position, name, minutes, id, category, hours."""
    if not found:
        return []
    lonlat = points_wgs84([t.point.x for _, t in found], [t.point.y for _, t in found])
    return [{"lon": round(lon, 6), "lat": round(lat, 6), "name": t.name, "minutes": round(s / 60, 1), "id": t.id,
             "category": t.category, "hours": t.hours} for (s, t), (lon, lat) in zip(found, lonlat, strict=True)]


def walk_paths(eg: ExtentGraph, origin: Point, targets: dict[str, list[Target]], cutoff_s: float, within_s: float,
               excluded: Collection[str] = (), choices: Mapping[str, str] | None = None) -> dict[str, Walk]:
    """One Dijkstra from the address (snap walk included): the nearest target of each set with its path, and the
    number of targets within `within_s`. The places in `excluded` (ids) count for nothing and are listed apart; a
    place in `choices` (set → id) takes the nearest's place when it is within reach."""
    choices = choices or {}
    snap = eg.snap(origin)
    if snap is None:
        return {sid: Walk(sid, None, None, None, None, [], 0) for sid in targets}
    t0 = snap[1] / eg.p.speed_mps
    eg.g.add_edge(SOURCE, snap[0], t=t0)
    try:
        dist, paths = nx.single_source_dijkstra(eg.g, SOURCE, cutoff=cutoff_s, weight="t")
    finally:
        eg.g.remove_node(SOURCE)
    out: dict[str, Walk] = {}
    for sid, pts in targets.items():
        near: list[tuple[float, Target]] = []
        out_of: list[tuple[float, Target]] = []
        nodes_of: dict[int, int] = {}                             # id(target) → its street node
        count = 0
        for tg in pts:
            s = eg.snap(tg.point)
            if s is None or s[0] not in dist:
                continue
            t = dist[s[0]] + s[1] / eg.p.speed_mps
            if tg.id is not None and tg.id in excluded:
                if t <= cutoff_s:
                    out_of.append((t, tg))
                continue
            if t <= within_s:
                count += 1
            if t <= cutoff_s:
                near.append((t, tg))
                nodes_of[id(tg)] = s[0]
        near.sort(key=lambda x: x[0])
        out_of.sort(key=lambda x: x[0])
        mine = next((n for n in near if n[1].id is not None and n[1].id == choices.get(sid)), None)
        shown = near[:NEARBY_MAX.get(sid, NEARBY_DEFAULT)]
        if mine is not None and mine not in shown:
            shown.append(mine)
        w = Walk(sid, None, None, None, None, [], count, _places(shown), excluded=_places(out_of),
                 place_ids=[tg.id for _, tg in near if tg.id is not None])
        first: dict[str, tuple[float, Target]] = {}
        for n in near:
            if n[1].category:
                first.setdefault(n[1].category, n)
        w.by_category = _places(list(first.values()))
        out[sid] = w
        if not near:
            continue
        t, tg = mine or near[0]
        pt, node = tg.point, nodes_of[id(tg)]
        nodes = paths[node][1:]                                   # drop the virtual source
        coords = [[origin.x, origin.y]] + [list(eg.net.nodes[nodes[0]])]
        for u, v in pairwise(nodes):
            coords += _edge_coords(eg, u, v)[1:]
        coords.append([pt.x, pt.y])
        metres = sum(((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2) ** 0.5 for a, b in pairwise(coords))
        wgs = points_wgs84([c[0] for c in coords], [c[1] for c in coords])
        (lon, lat), = points_wgs84([pt.x], [pt.y])
        w.minutes, w.metres, w.target_name = round(t / 60, 1), round(metres), tg.name
        w.target_lonlat, w.path = (round(lon, 6), round(lat, 6)), [[round(a, 6), round(b, 6)] for a, b in wgs]
        w.target_id, w.chosen = tg.id, mine is not None
    return out


STREET_MAX_M = 3000               # walk legs longer than this (straight) are not routed on the street network


def street_path(bundle: ConfigBundle, zones: ZoneSet, a: tuple[float, float], b: tuple[float, float]) -> list[list[float]] | None:
    """The walking path from a to b ([lon, lat]) on the street network, [lon, lat] points from a to b, or None when
    either end is off the mapped network or the walk is too long. For the walk legs of a transit itinerary, which
    ResRobot gives as two points only."""
    from shapely.geometry import LineString

    xa, ya = point_metric(*a)
    xb, yb = point_metric(*b)
    line = LineString([(xa, ya), (xb, yb)])
    if line.length > STREET_MAX_M:
        return None
    if line.length < 5:
        return [list(a), list(b)]
    search = line.buffer(max(250.0, line.length * 0.4))
    kommuner = sorted({zones.zones[zones.order[int(i)]].kommun_code for i in zones.tree.query(search, predicate="intersects")})
    net = load_network(kommuner) if kommuner else None
    if net is None:
        return None
    z = bundle.zone
    p = HeatmapParams("walk", z.speeds_mps["walk"], 3600.0, z.snap_max_m, dict(z.factors))
    eg = ExtentGraph(net, Extent("", (), Point(xa, ya).buffer(1.0), search, tuple(kommuner)), p, [])
    sa, sb = eg.snap(Point(xa, ya)), eg.snap(Point(xb, yb))
    if sa is None or sb is None:
        return None
    try:
        nodes = nx.shortest_path(eg.g, sa[0], sb[0], weight="t")
    except (nx.NetworkXNoPath, nx.NodeNotFound):
        return None
    coords = [[xa, ya], list(eg.net.nodes[nodes[0]])]
    for u, v in pairwise(nodes):
        coords += _edge_coords(eg, u, v)[1:]
    coords.append([xb, yb])
    return points_wgs84([c[0] for c in coords], [c[1] for c in coords])


def station_walks(eg: ExtentGraph, origin: Point, stations: dict[str, dict[str, Any]], cutoff_s: float) -> dict[str, float]:
    """Walk minutes from the address to each station centre within the cut-off."""
    snap = eg.snap(origin)
    if snap is None or not stations:
        return {}
    times = eg.times_from({snap[0]: snap[1] / eg.p.speed_mps}, cutoff_s)
    out = {}
    for key, st in stations.items():
        x, y = point_metric(st["lon"], st["lat"])
        s = eg.snap(Point(x, y))
        if s and s[0] in times:
            out[key] = round((times[s[0]] + s[1] / eg.p.speed_mps) / 60, 1)
    return out


def version(bundle: ConfigBundle, lat: float, lon: float) -> str:
    """Changes with the zone inputs (datasets, zone.yaml, poi.yaml), the centroids and the address."""
    from findhome.zone.analysis import version as zone_version
    from findhome.zone.centroid_build import load_centroids

    doc = load_centroids()
    blob = json.dumps([PAYLOAD_VERSION, zone_version(bundle, house_cfg(bundle)["sets"]), doc and doc.get("version"),
                       round(lat, 5), round(lon, 5)])
    return hashlib.sha256(blob.encode()).hexdigest()[:16]


def closest_by_category(bundle: ConfigBundle, set_id: str, w: Walk) -> list[dict[str, Any]]:
    """For a set of several POI categories (gym + sats): the nearest place of each, or None, the most specific (last)
    category first: "SATS", then "other gym". Empty for the other sets."""
    cats = bundle.zone.target_sets[set_id].poi
    if len(cats) < 2:
        return []
    found = {p["category"]: p for p in w.by_category}
    label = {c: bundle.poi.categories[c].label if c in bundle.poi.categories else c for c in cats}
    return [{"category": c, "label": label[c] if c == cats[-1] else f"other {label[c].lower()}", "place": found.get(c)}
            for c in reversed(cats)]


def house_analysis(bundle: ConfigBundle, zones: ZoneSet, lat: float, lon: float, excluded: Collection[str] = (),
                   choices: Mapping[str, str] | None = None) -> dict[str, Any]:
    """Everything measured from the address. Raises OutsideZones, or analysis.MissingData for a missing dataset.
    `excluded` and `choices` are your corrections of the services (service_places.py); the payload records the ones it
    saw (`place_ids`, `excluded_ids`, `choices`), so a stored analysis can be told from an out-of-date one."""
    from findhome.zone.analysis import MissingData, set_weights, targets_for
    from findhome.zone.centroid_build import load_centroids
    from findhome.zone.indices import (
        COMPONENT_LABELS,
        Components,
        ServiceInput,
        choice_cfg,
        indices,
        service_set_score,
    )
    from findhome.zone.measure import reachable_stops, window_counts
    from findhome.zone.targets import stop_modes

    z = bundle.zone
    hc = house_cfg(bundle)
    cutoff_s = float(hc["cutoff_min"]) * 60
    p = HeatmapParams("walk", z.speeds_mps["walk"], cutoff_s, z.snap_max_m, dict(z.factors))
    x, y = point_metric(lon, lat)
    origin = Point(x, y)
    ext = house_extent(zones, x, y, p.speed_mps * cutoff_s)
    net = load_network(ext.kommuner)
    if net is None:
        raise MissingData("no walking network yet: run `findhome geo fetch network`")
    sets = [s for s in hc["sets"] if s in z.target_sets]
    found = targets_for(bundle, ext, sets)
    eg = ExtentGraph(net, ext, p, [])
    icfg = z.indices
    within = choice_cfg(icfg)["within_min"] * 60
    walks = walk_paths(eg, origin, found, cutoff_s, within, excluded, choices)
    for sid, w in walks.items():
        w.by_category = closest_by_category(bundle, sid, w)

    # transport from the address: walks to rail and bus, lines and departures at the stops within access_min
    tt = load_timetable()
    snap = eg.snap(origin)
    comps = Components(rail_access_min=walks["rail"].minutes if "rail" in walks else None,
                       bus_access_min=walks["bus"].minutes if "bus" in walks else None, coverage=None)
    stops_detail: dict[str, Any] = {"reachable_stops": None, "modes": []}
    if tt is not None and snap is not None:
        stops = [s for s, _ in reachable_stops(eg, tt, icfg["access_min"], starts={snap[0]: snap[1] / p.speed_mps})]
        for w, spec in icfg["windows"].items():
            comps.lines[w], comps.frequency[w] = window_counts(tt, stops, tuple(spec["hours"]))
        stops_detail = {"reachable_stops": len(stops), "modes": sorted({m for s in stops for m in stop_modes(tt, s)}),
                        "lines": comps.lines, "frequency": comps.frequency}
    service_sets = [s for s in icfg["services"]["sets"] if s in walks]
    for sid in service_sets:
        comps.services_min[sid] = walks[sid].minutes
        comps.services_choice[sid] = float(walks[sid].count_within)
    weights = set_weights(bundle)
    ix = indices(comps, icfg, weights, (z.combined or {}).get("parts"))
    t_rows = [r for r in ix["derivation"]["transport"]["rows"] if r["name"] != COMPONENT_LABELS["coverage"]]
    ix["derivation"]["transport"] = {**ix["derivation"]["transport"], "rows": t_rows,
                                     "note": "Measured from the address; coverage (a share of a zone's homes) is left out."}
    services_detail = {sid: {"label": z.target_sets[sid].label, "walk_min": walks[sid].minutes,
                             "choice": float(walks[sid].count_within), "weight": weights.get(sid, 1.0),
                             "score": service_set_score(ServiceInput(walks[sid].minutes, float(walks[sid].count_within)), icfg)}
                       for sid in service_sets}

    doc = load_centroids()
    zone_stations = {}
    if doc and ext.zone_id in doc["zones"]:
        zone_stations = {c["key"]: doc["stations"][c["key"]] for c in doc["zones"][ext.zone_id]["centroids"]
                         if c["key"] in doc["stations"]}
    zz = zones.zones[ext.zone_id]
    return {
        "lat": lat, "lon": lon,
        "zone": {"id": zz.id, "name": zz.name, "district": zz.district, "kommun": zz.kommun,
                 "neighbours": neighbours(zones, zz.id)},
        "snapped": snap is not None, "snap_m": None if snap is None else round(snap[1]),
        "sets": list(walks),                                  # display order (jsonb objects do not keep it)
        "walks": {sid: w.as_dict() for sid, w in walks.items()},
        "place_ids": sorted({i for w in walks.values() for i in w.place_ids}),
        "excluded_ids": sorted({p["id"] for w in walks.values() for p in w.excluded}),
        "choices": dict(choices or {}),
        "set_labels": {sid: z.target_sets[sid].label for sid in walks},
        "transport": ix["transport"], "services": ix["services"], "combined": ix["combined"],
        "windows": ix["windows"], "derivation": ix["derivation"], "services_detail": services_detail,
        "stops": stops_detail, "choice_within_min": within / 60, "cutoff_min": cutoff_s / 60,
        "walk_colours": dict(z.walk_colours or {"green": 5, "yellow": 10}),
        "station_walks": station_walks(eg, origin, zone_stations, cutoff_s),
        "stations": {k: {"name": v.get("name"), "group": v.get("group"), "lat": v["lat"], "lon": v["lon"]}
                     for k, v in zone_stations.items()},
    }


def estimates(station_walks: dict[str, float], rows: list[dict], zone_rows: list[dict],
              labels: dict[str, str]) -> list[dict[str, Any]]:
    """Per point: walk to the best station + stored station → point minutes, window-weighted.

    rows: centroid_commute rows of the zone's stations (station_key, point_id, direction, day_type, window_label,
    window_weight, minutes). For each trip window the cheapest station (walk + transit) wins. A point without
    station rows falls back to the zone's own row (zone_rows: zone_commute rows of the zone), then to None."""
    best: dict[tuple, tuple[float, float, str, float]] = {}       # trip window → (total, weight, station, walk)
    for r in rows:
        walk = station_walks.get(r["station_key"])
        if walk is None or r["minutes"] is None:
            continue
        key = (r["point_id"], r["direction"], r["day_type"], r["window_label"])
        total = walk + float(r["minutes"])
        if key not in best or total < best[key][0]:
            best[key] = (total, float(r["window_weight"]), r["station_key"], walk)
    out: dict[str, dict[str, Any]] = {}
    per: dict[str, list[tuple[float, float, str, float]]] = {}
    for (pid, *_), v in best.items():
        per.setdefault(pid, []).append(v)
    for pid, vs in per.items():
        tw = sum(w for _, w, _, _ in vs) or 1.0
        top = min(vs, key=lambda v: v[0])
        out[pid] = {"point_id": pid, "label": labels.get(pid, pid), "minutes": round(sum(t * w for t, w, _, _ in vs) / tw, 1),
                    "source": "stations", "station": top[2], "walk_min": top[3], "windows": len(vs)}
    zp: dict[str, list[tuple[float, float]]] = {}
    for r in zone_rows:
        if r["minutes"] is not None:
            zp.setdefault(r["point_id"], []).append((float(r["minutes"]), float(r["window_weight"])))
    for pid, label in labels.items():
        if pid in out:
            continue
        if pid in zp:
            vs = zp[pid]
            out[pid] = {"point_id": pid, "label": label, "source": "zone",
                        "minutes": round(sum(m * w for m, w in vs) / (sum(w for _, w in vs) or 1), 1)}
        else:
            out[pid] = {"point_id": pid, "label": label, "source": None, "minutes": None}
    return [out[p] for p in labels if p in out]


REACH_DEFAULT = {"weight": 0.6, "good_min": 20.0, "bad_min": 60.0}
# Where a point's minutes come from, best first. The first is a ResRobot itinerary from this home (routes to your
# points); the last two are the Connectivity matrix (estimates: the walk to a station + the station's stored minutes,
# or the zone's own row). The Commute card (commute_results) is a manual check and never feeds the reach.
SOURCES = {"house_trip": "exact · house itinerary (routing_cache resrobot-trip)",
           "stations": "estimate · walk + station → point (centroid_commute)",
           "zone": "estimate · zone row (zone_commute)"}
EXACT = {"house_trip"}


def reach_cfg(bundle: ConfigBundle) -> dict[str, float]:
    return {**REACH_DEFAULT, **{k: float(v) for k, v in (house_cfg(bundle).get("reach") or {}).items()}}


def pick_minutes(house_trips: dict[str, float],
                 est: list[dict[str, Any]]) -> dict[str, tuple[float | None, str | None]]:
    """Per point: (minutes, source) from the best source that has it (SOURCES order)."""
    out: dict[str, tuple[float | None, str | None]] = {}
    for e in est:
        pid = e["point_id"]
        if house_trips.get(pid) is not None:
            out[pid] = (float(house_trips[pid]), "house_trip")
        elif e.get("minutes") is not None:
            out[pid] = (float(e["minutes"]), e.get("source") or "zone")
        else:
            out[pid] = (None, None)
    return out


def reach(minutes: dict[str, tuple[float | None, str | None]], labels: dict[str, str], weights: dict[str, float],
          cfg: dict[str, float]) -> dict[str, Any]:
    """0-100: how fast this home reaches your points by transit. Per point clamp((bad − m) / (bad − good)), mean
    weighted by the point weight; points without minutes are left out (and listed)."""
    good, bad = cfg["good_min"], cfg["bad_min"]
    rows, num, den, estimated = [], 0.0, 0.0, False
    for pid, (m, src) in minutes.items():
        w = float(weights.get(pid, 1.0))
        s = None if m is None else max(0.0, min(1.0, (bad - m) / (bad - good))) if bad > good else float(m <= good)
        rows.append({"name": labels.get(pid, pid), "input": "no minutes" if m is None else f"{m:g} min · {SOURCES.get(src, src)}",
                     "score": None if s is None else round(s, 3), "weight": w, "source": src, "estimate": src not in EXACT and m is not None})
        if s is not None and w > 0:
            num, den = num + w * s, den + w
            estimated = estimated or src not in EXACT
    return {"value": None if den == 0 else round(100 * num / den, 1), "rows": rows, "estimated": estimated,
            "minutes": {pid: [m, src] for pid, (m, src) in minutes.items()}}


def house_scores(house: dict[str, Any], r: dict[str, Any], cfg: dict[str, float],
                 combined_parts: dict[str, float] | None) -> dict[str, Any]:
    """The home's scores with reach: transport = (1 − w) × access + w × reach (access alone without reach),
    services as measured, combined from the two with zone.yaml combined.parts. Engineer-level derivation."""
    access, svc = house.get("transport"), house.get("services")
    w = cfg["weight"]
    rv = r["value"]
    if access is None and rv is None:
        transport = None
    elif rv is None:
        transport = access
    elif access is None:
        transport = rv
    else:
        transport = round((1 - w) * access + w * rv, 1)
    parts = combined_parts or {"transport": 0.5, "services": 0.5}
    have = [(v, parts.get(k, 0.0)) for k, v in (("transport", transport), ("services", svc)) if v is not None]
    tw = sum(x for _, x in have)
    combined_v = round(sum(v * x for v, x in have) / tw, 1) if tw else None
    n_est = sum(1 for row in r["rows"] if row["estimate"])
    note = (f"transport = (1 − {w:g}) × access {access if access is not None else '–'} + {w:g} × reach "
            f"{rv if rv is not None else '–'}; reach per point = clamp(({cfg['bad_min']:g} − min) / "
            f"({cfg['bad_min']:g} − {cfg['good_min']:g})), mean by point weight. Minutes source order: "
            + " > ".join(SOURCES) + f". {n_est} point(s) estimated." if rv is not None else
            "no minutes to your points: transport = access only")
    derivation = {
        "label": "Part", "scale": 100, "total": transport, "note": note,
        "rows": [{"name": "access (walk to rail/bus, lines, departures)", "input": "house_analysis → indices()",
                  "score": None if access is None else round(access / 100, 3), "weight": round(1 - w, 3) if rv is not None else 1.0},
                 {"name": "reach (minutes to your points)", "input": f"{len([x for x in r['rows'] if x['score'] is not None])} points",
                  "score": None if rv is None else round(rv / 100, 3), "weight": w if access is not None else 1.0}],
    }
    return {"transport": transport, "transport_access": access, "reach": rv, "reach_rows": r["rows"],
            "reach_minutes": r.get("minutes") or {},
            "services": svc, "combined": combined_v, "combined_parts": parts, "estimated": r["estimated"], "reach_cfg": cfg,
            "derivation": derivation}


def _tone(minutes: float | None, colours: dict[str, float]) -> str:
    if minutes is None:
        return "bad"
    return "good" if minutes <= colours.get("green", 5) else "neutral" if minutes <= colours.get("yellow", 10) else "bad"


def better_than(minutes: float, others: list[float]) -> float | None:
    """Share (0-100) of the values that take longer than `minutes`; ties count half."""
    if not others:
        return None
    longer = sum(1 for v in others if v > minutes) + 0.5 * sum(1 for v in others if v == minutes)
    return round(100 * longer / len(others), 1)


def insights(house: dict[str, Any], zone_detail: dict[str, Any] | None, estimates_: list[dict[str, Any]],
             zone_minutes: dict[str, float | None], all_zones: dict[str, list[float]],
             exact: dict[str, float]) -> dict[str, list[dict[str, Any]]]:
    """Short lines comparing the house with its zone and with every zone: per service set and per point.

    zone_minutes: per point, the house's zone's window-weighted minutes. all_zones: per point, every zone's minutes
    (for "better than N % of zones"). exact: per point, the minutes of the home's itinerary (routes to your points),
    preferred over the station estimate when computed: the same minutes the reach uses."""
    colours = house.get("walk_colours") or {}
    sets = []
    for sid in house.get("sets") or house["walks"]:
        w = house["walks"][sid]
        zd = (zone_detail or {}).get(sid) or {}
        label = house["set_labels"].get(sid, sid)
        mine = "none within reach" if w["minutes"] is None else f"{w['minutes']:g} min"
        zone = zd.get("walk_min")
        comp = "" if zone is None else f" (zone median {zone:g} min)"
        sets.append({"set": sid, "text": f"{label}: {mine}{comp}", "tone": _tone(w["minutes"], colours)})
    points = []
    for e in estimates_:
        pid = e["point_id"]
        own = exact.get(pid)
        m = own if own is not None else e["minutes"]
        if m is None:
            points.append({"point_id": pid, "text": f"{e['label']}: not computed yet", "compare": "", "tone": "neutral"})
            continue
        kind = "" if own is not None else " estimate"
        parts = [f"{e['label']}: {m:g} min{kind}"]
        zm, pct = zone_minutes.get(pid), better_than(m, all_zones.get(pid) or [])
        if zm is not None:
            parts.append(f"zone {zm:g} min")
        if pct is not None:
            parts.append(f"better than {round(pct)}% of zones")
        tone = "good" if pct is not None and pct >= 66 else "bad" if pct is not None and pct < 33 else "neutral"
        points.append({"point_id": pid, "text": parts[0] + (f" ({', '.join(parts[1:])})" if len(parts) > 1 else ""),
                       "compare": ", ".join(parts[1:]), "tone": tone})
    return {"sets": sets, "points": points}
