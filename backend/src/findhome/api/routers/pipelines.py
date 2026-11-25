"""Update pipelines: one per site (scan → details → pets → status → analysis → routes → score).

POST /api/sites/{slug}/update    start the site's pipeline (refused while one of the site's runs)
POST /api/update-all             every active site's pipeline at once, under one update id
GET  /api/updates/{update_id}    the pipelines of one Update all
GET  /api/pipelines?site=        recent pipeline runs, newest first
GET  /api/pipelines/{id}         one run with its steps and the scan, agent and job runs it started
POST /api/pipelines/{id}/cancel  stop it: the running step's run is cancelled, the next steps do not start
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from findhome.api.state import bundle
from findhome.core.db import get_conn
from findhome.pipeline import supervisor
from findhome.pipeline.config import COSTS, STEPS, defaults, not_applicable, site_pipeline

router = APIRouter(prefix="/api", tags=["pipelines"])


class PipelineIn(BaseModel):
    pipeline: dict[str, Any] | None = None      # None: remove the site's own section (back to the defaults)


def _methods(site) -> dict[str, list[str]]:
    script = site.script_scan()[0]
    browser = site.browser_scan()[0]
    batch = ((site.scan or {}).get("browser") or {}).get("batch_reads") or {}
    return {"scan": [m for m, ok in (("script", script), ("browser", browser)) if ok],
            **{step: (["script"] if script else []) + (["agent"] if browser or not script else [])
               + (["batch"] if step in batch else []) for step in ("details", "status")}}


@router.get("/sites/{slug}/pipeline")
async def site_pipeline_get(slug: str, conn=Depends(get_conn)):
    """The site's pipeline: each step's effective settings, the site's own section, the defaults, the methods the
    site allows, what each step costs, and its latest run."""
    b = bundle()
    site = b.sites.get(slug)
    if site is None:
        raise HTTPException(404, "unknown site")
    last = await (await conn.execute("SELECT * FROM pipeline_runs WHERE site_slug = %s ORDER BY started_at DESC LIMIT 1",
                                     (slug,))).fetchone()
    return {"site": slug, "name": site.name, "order": list(STEPS), "steps": site_pipeline(b, slug),
            "own": site.pipeline or {}, "defaults": defaults(b.agent), "methods": _methods(site), "costs": COSTS,
            "pages_max": site.browser_pages()[1], "last": last}


@router.put("/sites/{slug}/pipeline")
async def site_pipeline_put(slug: str, body: PipelineIn):
    """Write the site's `pipeline:` section to sites/<slug>/site.yaml (comments kept, validated first)."""
    from findhome.config.loader import ConfigError
    from findhome.config.store import get_store
    from findhome.config.writer import apply_site_ops

    store = get_store()
    site = bundle().sites.get(slug)
    if site is None:
        raise HTTPException(404, "unknown site")
    if body.pipeline is None:
        ops = [{"op": "remove", "path": "/pipeline"}] if site.pipeline else []
    else:
        na = not_applicable(site)                     # a step the site does without is never written
        ops = [{"op": "add", "path": "/pipeline",
                "value": {k: body.pipeline[k] for k in STEPS if k in body.pipeline and k not in na}}]
        unknown = set(body.pipeline) - set(STEPS)
        if unknown:
            raise HTTPException(422, f"unknown step(s) {sorted(unknown)}")
    try:
        if ops:
            apply_site_ops(slug, ops, store.cdir, store.sdir)
    except ConfigError as exc:
        raise HTTPException(422, "; ".join(exc.errors)) from exc
    store.reload()
    return {"steps": site_pipeline(bundle(), slug), "own": bundle().sites[slug].pipeline or {}}


@router.post("/sites/{slug}/update")
async def update(slug: str):
    try:
        row = await supervisor.start(bundle(), slug)
    except supervisor.PipelineError as exc:
        raise HTTPException(409, str(exc)) from exc
    return {"pipeline": row}


@router.post("/update-all")
async def update_all():
    """Every active site's update at once; sites already updating are reported under `skipped`."""
    return await supervisor.start_all(bundle())


@router.get("/updates/{update_id}")
async def update_run(update_id: str, conn=Depends(get_conn)):
    rows = await (await conn.execute("SELECT * FROM pipeline_runs WHERE update_id::text = %s ORDER BY site_slug",
                                     (update_id,))).fetchall()
    if not rows:
        raise HTTPException(404, "unknown update")
    return {"update_id": update_id, "pipelines": rows}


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
