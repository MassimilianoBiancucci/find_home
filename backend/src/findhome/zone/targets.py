"""Target points of a target set (zone.yaml target_sets) inside an area: stops by transit mode, POIs by category."""
from __future__ import annotations

from collections.abc import Callable
from typing import NamedTuple

from shapely.geometry import Point
from shapely.geometry.base import BaseGeometry

from findhome.config.models import TargetSet
from findhome.geo.store import PoiIndex, TimetableIndex


class Target(NamedTuple):
    """A stop or a place of a target set. The id, category and opening hours are known for places only."""
    point: Point                               # EPSG:3006
    name: str
    id: str | None = None                      # the OpenStreetMap id (n…, w…, r…)
    category: str | None = None                # the poi.yaml category
    hours: str | None = None


def stop_modes(timetable: TimetableIndex, stop_id: str) -> set[str]:
    return {ln["mode"] for ln in timetable.lines_at(stop_id)}


def target_points(ts: TargetSet, geom: BaseGeometry, timetable: TimetableIndex | None,
                  load_poi: Callable[[str], PoiIndex | None]) -> list[Target]:
    """Every target of the set inside geom. A place found in several categories of the set (a SATS is also a gym)
    counts once, under the last of them."""
    out: list[Target] = []
    seen: dict[str, int] = {}                  # place id → its index in out
    if ts.stops and timetable is not None:
        wanted = set(ts.stops)
        for i in timetable.tree.query(geom, predicate="intersects"):
            sid = timetable.ids[int(i)]
            if stop_modes(timetable, sid) & wanted:
                out.append(Target(timetable.points[int(i)], timetable.stops[sid].get("name") or sid))
    for cat in ts.poi:
        idx = load_poi(cat)
        if idx is None:
            continue
        for i in idx.tree.query(geom, predicate="intersects"):
            props = idx.features[int(i)].get("properties") or {}
            pid = props.get("id")
            t = Target(idx.points[int(i)], props.get("name") or cat, pid, cat, props.get("opening_hours"))
            if pid is not None and pid in seen:
                out[seen[pid]] = t
                continue
            if pid is not None:
                seen[pid] = len(out)
            out.append(t)
    return out
