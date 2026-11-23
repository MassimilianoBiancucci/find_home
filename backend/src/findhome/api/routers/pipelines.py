"""Update pipelines: one per site (scan → details → pets → status → analysis → routes → score).

POST /api/sites/{slug}/update    start the site's pipeline (refused while one of the site's runs)
GET  /api/pipelines?site=        recent pipeline runs, newest first
GET  /api/pipelines/{id}         one run with its steps and the scan, agent and job runs it started
POST /api/pipelines/{id}/cancel  stop it: the running step's run is cancelled, the next steps do not start
"""
from __future__ import annotations

from fastapi import APIRouter, Depends, HTTPException

from findhome.api.state import bundle
from findhome.core.db import get_conn
from findhome.pipeline import supervisor
from findhome.pipeline.config import COSTS, STEPS

router = APIRouter(prefix="/api", tags=["pipelines"])


@router.post("/sites/{slug}/update")
async def update(slug: str):
    try:
        row = await supervisor.start(bundle(), slug)
    except supervisor.PipelineError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"pipeline": row}


@router.get("/pipelines")
async def pipelines(site: str | None = None, limit: int = 20, conn=Depends(get_conn)):
    where, params = ("WHERE site_slug = %s", [site]) if site else ("", [])
    rows = await (await conn.execute(f"SELECT * FROM pipeline_runs {where} ORDER BY started_at DESC LIMIT %s",
                                     [*params, min(limit, 200)])).fetchall()
    return {"items": rows, "steps": list(STEPS), "costs": COSTS}


@router.get("/pipelines/{pid}")
async def pipeline(pid: str, conn=Depends(get_conn)):
    row = await (await conn.execute("SELECT * FROM pipeline_runs WHERE id = %s", (pid,))).fetchone()
    if not row:
        raise HTTPException(404, "unknown pipeline run")
    runs = {
        "scan_runs": await (await conn.execute(
            "SELECT id, site_slug, status, started_at, finished_at, counts FROM scan_runs WHERE pipeline_run_id = %s "
            "ORDER BY started_at", (pid,))).fetchall(),
        "agent_runs": await (await conn.execute(
            "SELECT id, profile, status, started_at, finished_at, cost_usd, summary FROM agent_runs "
            "WHERE pipeline_run_id = %s ORDER BY started_at", (pid,))).fetchall(),
        "job_runs": await (await conn.execute(
            "SELECT id, job_key, status, started_at, finished_at, counts FROM job_runs WHERE pipeline_run_id = %s "
            "ORDER BY started_at", (pid,))).fetchall(),
    }
    return {**row, "order": list(STEPS), **runs}


@router.post("/pipelines/{pid}/cancel")
async def cancel(pid: str):
    try:
        return await supervisor.cancel(pid)
    except supervisor.PipelineError as exc:
        raise HTTPException(404, str(exc)) from exc
