"""Your corrections of the nearby services: places excluded for every home, and the place chosen for one home and
target set instead of the nearest.

A correction never enters the analysis version: a stored house analysis records the places it counted, the ones it
left out and the choices it used (zone/house.py), and FRESH_SQL compares them with the tables. So a change concerns
only the homes with that place within reach, and an analysis computed from older corrections is never used.

The homes a change concerns are analysed and scored again by one background queue (`queue_refresh`). It lives in this
process: after a restart, Recompute finds the homes left, since their analysis no longer counts as current."""
from __future__ import annotations

import asyncio
import logging
from typing import Any

from findhome.config.loader import ConfigBundle
from findhome.geo.store import load_poi

log = logging.getLogger(__name__)

# a listing_location row (alias ll) agrees with the exclusions and choices of now
FRESH_SQL = """NOT EXISTS (SELECT 1 FROM service_exclusions e WHERE ll.payload->'place_ids' ? e.poi_id)
    AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(ll.payload->'excluded_ids') AS x(poi_id)
                    WHERE NOT EXISTS (SELECT 1 FROM service_exclusions e WHERE e.poi_id = x.poi_id))
    AND coalesce(ll.payload->'choices', '{}') = coalesce((SELECT jsonb_object_agg(c.set_id, c.poi_id)
                    FROM service_choices c WHERE c.listing_id = ll.listing_id), '{}')"""


def service_sets(b: ConfigBundle) -> dict[str, list[str]]:
    """The target sets you can correct and their POI categories: the services, never the stops."""
    wanted = b.zone.indices.get("services", {}).get("sets", [])
    return {s: ts.poi for s in wanted if (ts := b.zone.target_sets.get(s)) and ts.poi and not ts.stops}


def find_place(b: ConfigBundle, poi_id: str) -> dict[str, Any] | None:
    """A place of the services by its OpenStreetMap id, from data/geo/poi; None when it is not in the data."""
    for cat in dict.fromkeys(c for cats in service_sets(b).values() for c in cats):
        idx = load_poi(cat)
        for f in idx.features if idx else ():
            p = f["properties"]
            if p.get("id") == poi_id:
                lon, lat = f["geometry"]["coordinates"]
                return {"poi_id": poi_id, "category": cat, "name": p.get("name"), "lat": lat, "lon": lon}
    return None


async def corrections_for(conn, listing_id) -> tuple[set[str], dict[str, str]]:
    """(excluded place ids, this home's choices by set)."""
    ex = await (await conn.execute("SELECT poi_id FROM service_exclusions")).fetchall()
    ch = await (await conn.execute("SELECT set_id, poi_id FROM service_choices WHERE listing_id = %s",
                                   (listing_id,))).fetchall()
    return {r["poi_id"] for r in ex}, {r["set_id"]: r["poi_id"] for r in ch}


async def excluded_places(conn, b: ConfigBundle) -> list[dict[str, Any]]:
    """Every excluded place, newest first; `in_data` is false when its id is gone from data/geo/poi."""
    rows = await (await conn.execute("SELECT * FROM service_exclusions ORDER BY excluded_at DESC")).fetchall()
    return [{**r, "in_data": find_place(b, r["poi_id"]) is not None} for r in rows]


async def exclude(conn, place: dict[str, Any]) -> list[Any]:
    """Leave a place out for every home and drop the choices of it. Returns the listings concerned."""
    await conn.execute("""INSERT INTO service_exclusions (poi_id, category, name, lat, lon)
                          VALUES (%(poi_id)s, %(category)s, %(name)s, %(lat)s, %(lon)s) ON CONFLICT DO NOTHING""", place)
    chose = await (await conn.execute("DELETE FROM service_choices WHERE poi_id = %s RETURNING listing_id",
                                      (place["poi_id"],))).fetchall()
    near = await _listing_ids(conn, "place_ids", place["poi_id"])
    return list(dict.fromkeys([*near, *(r["listing_id"] for r in chose)]))


async def restore(conn, poi_id: str) -> list[Any] | None:
    """Count an excluded place again. Returns the listings concerned, or None when it was not excluded."""
    row = await (await conn.execute("DELETE FROM service_exclusions WHERE poi_id = %s RETURNING poi_id",
                                    (poi_id,))).fetchone()
    return None if row is None else await _listing_ids(conn, "excluded_ids", poi_id)


async def choose(conn, listing_id, set_id: str, poi_id: str) -> None:
    await conn.execute("""INSERT INTO service_choices (listing_id, set_id, poi_id) VALUES (%s, %s, %s)
                          ON CONFLICT (listing_id, set_id) DO UPDATE SET poi_id = excluded.poi_id, chosen_at = now()""",
                       (listing_id, set_id, poi_id))


async def clear_choice(conn, listing_id, set_id: str) -> None:
    await conn.execute("DELETE FROM service_choices WHERE listing_id = %s AND set_id = %s", (listing_id, set_id))


async def _listing_ids(conn, key: str, poi_id: str) -> list[Any]:
    rows = await (await conn.execute("""SELECT ll.listing_id FROM listing_location ll JOIN listings l ON l.id = ll.listing_id
                                        WHERE l.status <> 'archived' AND ll.payload->(%s::text) ? %s""",
                                     (key, poi_id))).fetchall()
    return [r["listing_id"] for r in rows]


# ── the queue: one home at a time, each once however many changes concern it ──────────────
_pending: dict[Any, None] = {}
_working = False
_task: asyncio.Task | None = None


def pending() -> int:
    """Homes still to analyse and score again, the one in progress included."""
    return len(_pending) + _working


def queue_refresh(listing_ids: list[Any]) -> None:
    """Analyse and score these homes again in the background. Call it after the change is committed: a home taken
    before would be read with the old corrections."""
    global _task
    _pending.update(dict.fromkeys(listing_ids))
    if _pending and (_task is None or _task.done()):
        _task = asyncio.create_task(_drain())


async def _drain() -> None:
    global _working
    from findhome.core.db import pool
    from findhome.rescore import refresh_listings

    while _pending:
        lid = next(iter(_pending))
        del _pending[lid]                      # first: a change during the work puts it back
        _working = True
        try:
            async with pool().connection() as conn:
                await refresh_listings(conn, [lid])
        except Exception as exc:  # noqa: BLE001 - one home must not stop the others; Recompute finds it again
            log.warning("services changed: refreshing listing %s failed: %s", lid, exc)
        finally:
            _working = False
