"""Exact routes to your points for the best homes.

Every home is scored first with the free estimate of its minutes to your points. The ones scoring at or above a
threshold (`routes.min_score`, 0.70 by default) get one ResRobot itinerary per point (`trips_to`, cached per ~100 m
cell, so a neighbour's routes are free) and are scored again: the second score is the true one, and it may fall below
the threshold. Below it, the routes stay a button on the listing page. Never more calls than the provider budget
(`providers.yaml budget.max_routing_calls_per_run`).
"""
from __future__ import annotations

import logging
from typing import Any

from findhome.api.state import bundle, registry
from findhome.domain.commute import resolve_point_coords
from findhome.domain.probe import point_destinations, trips_to, uncached_trips
from findhome.providers.base import LatLon

log = logging.getLogger(__name__)
DEFAULT_MIN_SCORE = 0.70


def min_score(b) -> float:
    """The routes threshold: agent.yaml pipeline.defaults.routes.min_score (0.70 when unset)."""
    defaults = ((b.agent.pipeline or {}).get("defaults") or {}).get("routes") or {}
    return float(defaults.get("min_score", DEFAULT_MIN_SCORE))


async def candidates(conn, b, threshold: float, ids: list[Any] | None = None) -> list[dict]:
    """Listings scoring at or above the threshold under the current config, not archived nor rejected by you, with
    coordinates; `ids` narrows them. Best first."""
    where, params = ["s.total >= %s", "l.status NOT IN ('archived', 'rejected')", "l.lat IS NOT NULL"], \
        [b.config_hash, threshold]
    if ids is not None:
        where.append("l.id = ANY(%s)")
        params.append(list(ids))
    return await (await conn.execute(
        f"""SELECT l.*, s.total AS score FROM listings l JOIN scores s ON s.listing_id = l.id AND s.config_hash = %s
            WHERE {' AND '.join(where)} ORDER BY s.total DESC""", params)).fetchall()


async def _points(conn, b):
    coords = await resolve_point_coords(conn, registry(), b.locations.points,
                                        int(b.providers.cache.get("geocode_ttl_days", 365)))
    return point_destinations(b, coords)


async def plan_routes(conn, b, rows: list[dict]) -> dict[str, int]:
    """The ResRobot calls these listings' routes would cost (cached trips are free); nothing is spent."""
    dests = await _points(conn, b)
    calls = 0
    for L in rows:
        calls += await uncached_trips(conn, LatLon(float(L["lat"]), float(L["lon"])), dests)
    return {"listings": len(rows), "calls": calls, "points": len(dests)}


async def compute_routes(conn, ids: list[Any] | None, threshold: float | None = None, b=None,
                         dry: bool = False, budget: int | None = None) -> dict[str, Any]:
    """For the listings (ids; None = every one) scoring ≥ threshold: the itineraries to your points, then the house
    scores (reach with exact minutes) and the score again. Returns the calls spent and the listings done; a listing
    whose calls would pass the budget is left for later (`skipped_budget`)."""
    from findhome.api.routers.house import house_payload, house_scores_for
    from findhome.rescore import score_listings

    b = b or bundle()
    threshold = min_score(b) if threshold is None else threshold
    rows = await candidates(conn, b, threshold, ids)
    if dry:
        return {"threshold": threshold, **await plan_routes(conn, b, rows)}
    left = int(budget if budget is not None else b.providers.budget["max_routing_calls_per_run"])
    dests, reg = await _points(conn, b), registry()
    spent, done, skipped, failed = 0, [], 0, []
    for L in rows:
        origin = LatLon(float(L["lat"]), float(L["lon"]))
        need = await uncached_trips(conn, origin, dests)
        if need > left:
            skipped += 1
            continue
        try:
            if need:
                await trips_to(conn, reg, b, origin, dests)
            async with conn.transaction():
                house = await house_payload(conn, b, L)
                await house_scores_for(conn, b, L, house)
        except Exception as exc:  # noqa: BLE001 - one home must not stop the others
            failed.append(L["short_id"])
            log.info("routes of %s: %s", L["short_id"], getattr(exc, "detail", exc))
            continue
        spent, left = spent + need, left - need
        done.append(L)
    await score_listings(conn, [L["id"] for L in done], b)
    after = {r["listing_id"]: r for r in await (await conn.execute(
        "SELECT listing_id, total FROM scores WHERE config_hash = %s AND listing_id = ANY(%s)",
        (b.config_hash, [L["id"] for L in done]))).fetchall()}
    return {"threshold": threshold, "candidates": len(rows), "done": len(done), "calls": spent,
            "skipped_budget": skipped, "failed": failed,
            "listings": [{"short_id": L["short_id"], "before": float(L["score"]),
                          "after": None if after.get(L["id"], {}).get("total") is None
                          else float(after[L["id"]]["total"])} for L in done]}


# ── the job: routes_exact (in the app) ──────────────────────
async def run_routes_job(pool, run_id: str) -> None:
    """routes_exact: each item's routes and new score, one home at a time; the run closes when every item is done.
    The subset already picked the homes (above the threshold, still estimated), so each item is taken as it is."""
    from psycopg.types.json import Jsonb

    from findhome.jobs.service import _all, _close_run, _counts

    b = bundle()
    async with pool.connection() as conn:
        items = await _all(conn, """SELECT i.id, i.listing_id, l.short_id, s.total AS score FROM job_items i
                                    JOIN listings l ON l.id = i.listing_id
                                    LEFT JOIN scores s ON s.listing_id = l.id AND s.config_hash = %s
                                    WHERE i.job_run_id = %s AND i.state = 'queued' ORDER BY i.position""",
                           (b.config_hash, run_id))
        await conn.commit()
    left = int(b.providers.budget["max_routing_calls_per_run"])
    for it in items:
        async with pool.connection() as conn:
            try:
                status = (await (await conn.execute("SELECT status FROM job_runs WHERE id = %s", (run_id,))).fetchone())
                if status and status["status"] != "running":            # cancelled
                    break
                res = await compute_routes(conn, [it["listing_id"]], 0.0, b, budget=left)
                left -= res["calls"]
                done = res["listings"][0] if res["listings"] else None
                if res["skipped_budget"]:
                    state, outcome, note = "skipped", "skipped", "over the routing budget of this run"
                elif not done:
                    state, outcome, note = "error", "error", "no coordinates, no score, or no house analysis"
                else:
                    state, outcome = "done", "changed" if done["after"] != done["before"] else "unchanged"
                    note = f"{res['calls']} ResRobot call(s); score {done['before']:.2f} → " + (
                        f"{done['after']:.2f}" if done["after"] is not None else "rejected")
                await conn.execute("""UPDATE job_items SET state = %s, outcome = %s, note = %s, before = %s, after = %s,
                                             at = clock_timestamp() WHERE id = %s""",
                                   (state, outcome, note, Jsonb({"score": it["score"]}),
                                    Jsonb({"score": done["after"]}) if done else None, it["id"]))
                await conn.execute("UPDATE job_runs SET counts = %s WHERE id = %s",
                                   (Jsonb(await _counts(conn, run_id)), run_id))
            except Exception as exc:  # noqa: BLE001 - one home must not stop the run
                await conn.rollback()
                await conn.execute("UPDATE job_items SET state = 'error', outcome = 'error', note = %s WHERE id = %s",
                                   (str(exc)[:300], it["id"]))
            await conn.commit()
    async with pool.connection() as conn:
        row = await (await conn.execute("SELECT status FROM job_runs WHERE id = %s", (run_id,))).fetchone()
        if row and row["status"] == "running":
            await _close_run(conn, run_id, "ok")
        await conn.commit()


async def preview_calls(conn, b, rows: list[dict]) -> int:
    """The calls a routes_exact execution over these listings (ids) would spend."""
    if not rows:
        return 0
    full = await (await conn.execute("SELECT id, lat, lon FROM listings WHERE id = ANY(%s) AND lat IS NOT NULL",
                                     ([r["id"] for r in rows],))).fetchall()
    return (await plan_routes(conn, b, full))["calls"]
