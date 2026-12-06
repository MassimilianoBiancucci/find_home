"""Commute matrix and score recomputation."""
from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from findhome.api.state import bundle, registry
from findhome.core.db import get_conn
from findhome.db import repo
from findhome.domain.commute import RunBudget, compute_listing, resolve_point_coords
from findhome.domain.lifecycle import STOPPED_SQL
from findhome.domain.models import CommuteRequest
from findhome.rescore import _analysed, ensure_coords, passes, plan_refresh, refresh_rows
from findhome.rescore import score_rows as _score_rows

router = APIRouter(prefix="/api", tags=["commute & scores"])
log = logging.getLogger(__name__)


SCOPES = ("new", "active", "all")


class RecomputeBody(BaseModel):
    short_ids: list[str] | None = None
    background: bool = False     # in the background: missing house analyses first, then scores
    scope: str | None = None     # new | active | all (background only; default all)
    dry: bool = False            # with scope: only the counts, nothing written


@router.post("/commute/compute")
async def compute(body: CommuteRequest, conn=Depends(get_conn)):
    b, reg = bundle(), registry()
    budget = RunBudget(body.budget if body.budget is not None else int(b.providers.budget["max_routing_calls_per_run"]))
    coords = await resolve_point_coords(conn, reg, b.locations.points, int(b.providers.cache.get("geocode_ttl_days", 365)))
    results = {}
    for sid in body.short_ids:
        L = await ensure_coords(conn, reg, await repo.get_listing(conn, sid))
        if L["lat"] is None:
            results[L["short_id"]] = {"error": "no coordinates (address could not be geocoded)"}
            continue
        results[L["short_id"]] = await compute_listing(conn, reg, b, L, coords, budget, body.dry_run, body.provider)
    return {"config_hash": b.config_hash, "budget_used": budget.used, "budget_max": budget.max_calls,
            "providers": reg.status(), "results": results}


@router.get("/commute/{short_id}")
async def commute(short_id: str, conn=Depends(get_conn)):
    L = await repo.get_listing(conn, short_id)
    return {"short_id": L["short_id"], "items": await repo.commute_for(conn, L["id"], bundle().config_hash)}


async def scope_rows(conn, b, scope: str) -> list[dict]:
    """The listings a Recompute scope covers. `all`: every listing not archived. `active`: not rejected by your status
    nor by the hard filters (under the current config's score; a listing never scored counts). `new`: the active ones
    without a score for the current config, or passing without a house analysis for the current inputs."""
    if scope not in SCOPES:
        raise HTTPException(422, f"scope: one of {', '.join(SCOPES)}")
    if scope == "all":
        return await (await conn.execute("SELECT * FROM listings WHERE status <> 'archived'")).fetchall()
    rows = await (await conn.execute(
        f"""SELECT l.*, s.listing_id IS NOT NULL AS has_score FROM listings l
           LEFT JOIN scores s ON s.listing_id = l.id AND s.config_hash = %s
           WHERE l.status NOT IN {STOPPED_SQL} AND (s.listing_id IS NULL OR s.total IS NOT NULL)""",
        (b.config_hash,))).fetchall()
    if scope == "active":
        return rows
    done = await _analysed(conn, b, rows)
    return [L for L in rows if not L["has_score"] or (L["id"] not in done and passes(b, L)
                                                       and (L["lat"] is not None or L.get("address_raw")))]


@router.post("/scores/recompute")
async def recompute(body: RecomputeBody | None = None, conn=Depends(get_conn)):
    """Scores under the current config. With `scope` (new | active | all) and `dry`: the counts only (listings, house
    analyses, geocoder calls, ResRobot calls: always 0). With `background`: the scope's listings (all by default),
    geocoded and analysed when missing, then scored; follow it on GET /api/scores/recompute/status."""
    b = bundle()
    if body and body.dry:
        rows = await scope_rows(conn, b, body.scope or "all")
        return {"scope": body.scope or "all", **await plan_refresh(conn, b, rows)}
    if body and body.background:
        if _JOB["running"]:
            return _status()
        scope = body.scope or "all"
        if scope not in SCOPES:
            raise HTTPException(422, f"scope: one of {', '.join(SCOPES)}")
        _JOB.update(running=True, phase="starting", scope=scope, done=0, total=0, analysed=0, failed=0, result=None,
                    error=None, started_at=datetime.now(UTC).isoformat(), finished_at=None)
        _JOB["task"] = asyncio.create_task(_recompute_all(scope))
        return _status()
    if body and body.short_ids:
        rows = [await repo.get_listing(conn, s) for s in body.short_ids]
    else:
        rows = await (await conn.execute("SELECT * FROM listings WHERE status <> 'archived'")).fetchall()
    return {"config_hash": b.config_hash, **await _score_rows(conn, b, rows)}


@router.get("/scores/recompute/status")
async def recompute_status():
    return _status()


_JOB: dict[str, Any] = {"running": False, "phase": None, "scope": None, "done": 0, "total": 0, "analysed": 0,
                        "failed": 0, "result": None, "error": None, "started_at": None, "finished_at": None, "task": None}


def _status() -> dict[str, Any]:
    return {k: v for k, v in _JOB.items() if k != "task"}


async def _recompute_all(scope: str = "all") -> None:
    """Background recompute of a scope: coordinates, the passing homes' missing house analyses, then every score."""
    from findhome.core.db import pool

    b = bundle()
    try:
        async with pool().connection() as conn:
            rows = await scope_rows(conn, b, scope)
            res = await refresh_rows(conn, b, rows, _JOB, commit=True)
            _JOB["result"] = {"config_hash": b.config_hash, "scope": scope, **res}
    except Exception as exc:  # noqa: BLE001 - shown on the page
        log.exception("recompute failed")
        _JOB["error"] = str(exc)
    finally:
        _JOB.update(running=False, phase="done", finished_at=datetime.now(UTC).isoformat())
