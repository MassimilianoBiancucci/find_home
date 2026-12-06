"""The pipeline's steps. Each takes the context and the step's settings, starts its run (carrying the pipeline id),
waits for it to end and returns what it did (`counts`, the run ids, `note`); it raises StepFailed when the step
failed. `state: skipped` means there was nothing to do."""
from __future__ import annotations

from typing import Any

from findhome.core.db import pool
from findhome.pipeline.supervisor import Ctx, StepFailed, link, listings, wait_agent


async def _job_run(ctx: Ctx, key: str, subset: dict[str, Any], cfg: dict[str, Any]) -> dict:
    """A job run on the site for this step: the job's own subset with the step's overrides; n and model from the
    step. Linked to the pipeline."""
    from findhome.jobs import service

    async with pool().connection() as conn:
        job = await service.get_job(conn, key)
        settings = {**job["settings"], "subset": {**(job["settings"].get("subset") or {}), **subset,
                                                 "sites": [ctx.slug]}, "launcher": "cli"}
        for k in ("n", "model"):
            if cfg.get(k) is not None:
                settings[k] = cfg[k]
        try:
            run = await service.create_run(conn, key, ctx.bundle.config_hash, settings)
        except service.JobError as exc:
            raise StepFailed(str(exc)) from exc
        await conn.commit()
    ctx.record["job_run"] = str(run["id"])
    await link("job_runs", run["id"], ctx.pid)
    return run


async def _agent_job(ctx: Ctx, run: dict, profile: str) -> dict[str, Any]:
    """Start the job run's agent, wait for it, and report the job's counts."""
    from findhome.agentrun import launcher
    from findhome.jobs import service

    try:
        agent = await launcher.start(ctx.bundle, profile, service.agent_params(run), "cli")
    except launcher.AgentRunError as exc:
        async with pool().connection() as conn:
            await service._close_run(conn, run["id"], "error", str(exc))
            await conn.commit()
        raise StepFailed(str(exc)) from exc
    await link("agent_runs", agent["id"], ctx.pid)
    async with pool().connection() as conn:
        await service.link_agent_run(conn, run["id"], agent["id"])
        await conn.commit()
    done = await wait_agent(ctx, agent["id"], profile)
    return {**done, "counts": await _counts(run["id"]),
            "state": "partial" if done["agent_status"] == "partial" else "done"}


async def _counts(job_run_id) -> dict:
    from findhome.jobs import service

    async with pool().connection() as conn:
        await service.finalize_agent_runs(conn)
        await conn.commit()
        return await service._counts(conn, job_run_id)


async def _empty(run: dict) -> bool:
    if run["counts"].get("queued"):
        return False
    from findhome.jobs import service

    async with pool().connection() as conn:
        await service._close_run(conn, run["id"], "ok")
        await conn.commit()
    return True


# ── the steps ──────────────────────────────────────────────
async def scan(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """The scripted scan (it also reads the new passing homes' pages), or the browser agent in your Chrome."""
    if cfg.get("method") == "script":
        from findhome.scanning.runner import ScanError, scan_site

        async with pool().connection() as conn:
            try:
                summary = await scan_site(conn, ctx.bundle, ctx.slug, trigger="pipeline")
            except ScanError as exc:
                raise StepFailed(str(exc)) from exc
            await conn.commit()
        if summary.get("scan_run"):
            ctx.record["scan_run"] = summary["scan_run"]
            await link("scan_runs", summary["scan_run"], ctx.pid)
        if summary.get("errors") and not summary.get("seen"):
            raise StepFailed("; ".join(summary["errors"])[:300])
        keys = ("seen", "new", "changed", "unchanged", "details_read", "analysed", "status_closed", "requests")
        return {"counts": {k: summary[k] for k in keys if summary.get(k) is not None},
                "state": "partial" if summary.get("errors") else "done"}
    from findhome.agentrun import launcher

    params = {"site": ctx.slug, **({"pages": cfg["pages"]} if cfg.get("pages") else {}),
              **({"model": cfg["model"]} if cfg.get("model") else {})}
    try:
        agent = await launcher.start(ctx.bundle, "browser_scan", params, "cli")
    except launcher.AgentRunError as exc:
        raise StepFailed(str(exc)) from exc
    await link("agent_runs", agent["id"], ctx.pid)
    done = await wait_agent(ctx, agent["id"], "browser_scan")
    async with pool().connection() as conn:
        rows = await (await conn.execute(
            "UPDATE scan_runs SET pipeline_run_id = %s WHERE agent_run_id = %s RETURNING id, counts",
            (ctx.pid, agent["id"]))).fetchall()
        await conn.commit()
    pages = [pg for r in rows for pg in ((r["counts"] or {}).get("pages") or {}).values()]   # one entry per result page
    counts = {"pages": len(pages), "seen": sum(pg.get("cards") or 0 for pg in pages),
              "new": sum(pg.get("new") or 0 for pg in pages), "changed": sum(pg.get("updated") or 0 for pg in pages)}
    return {**done, "counts": counts, "state": "partial" if done["agent_status"] == "partial" else "done"}


async def details(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """The passing homes on the site that are new or miss data, read again only after refresh_days (A8.5)."""
    subset = {"passes_hard_filters": True, "missing_fields": True,
              "exclude_details_checked_within_days": int(cfg.get("refresh_days") or 15), "order": "score_desc"}
    if cfg.get("method") == "script":
        from findhome.jobs.details import run_details_script

        run = await _job_run(ctx, "listing_details_script", subset, cfg)
        if await _empty(run):
            return {"state": "skipped", "note": "nothing to read"}
        await run_details_script(pool(), str(run["id"]))
        return {"counts": await _counts(run["id"])}
    run = await _job_run(ctx, "listing_details", subset, cfg)
    if await _empty(run):
        return {"state": "skipped", "note": "nothing to read"}
    # batch: one script reads the pages from inside Chrome and posts them; the agent reads only what it left
    return await _agent_job(ctx, run, "listing_details_batch" if cfg.get("method") == "batch" else "listing_details")


async def pets(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """pet_text on the site's passing homes still unknown with a stored description: keyword rules, then the agent."""
    from findhome.jobs import service

    subset = {"passes_hard_filters": True, "pet_status": ["unknown"], "has_description": True}
    run = await _job_run(ctx, "pet_text", subset, cfg)
    async with pool().connection() as conn:
        decided = await service.keywords_first(conn, run["id"])
        await conn.commit()
    if run["counts"].get("queued", 0) - decided <= 0:
        async with pool().connection() as conn:
            await service._close_run(conn, run["id"], "ok")
            await conn.commit()
        return {"state": "skipped" if not decided else "done", "counts": await _counts(run["id"]),
                "note": f"the keyword rules decided {decided}" if decided else "nothing to read"}
    return await _agent_job(ctx, run, "pet_text")


async def status(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """The site's due ads (the status job's own subset: not listed by the last scan, or stale), not rejected by you."""
    if cfg.get("method") == "script":
        from findhome.jobs.status import run_status_script

        run = await _job_run(ctx, "listing_status_script", {}, cfg)
        if await _empty(run):
            return {"state": "skipped", "note": "nothing due"}
        await run_status_script(pool(), str(run["id"]))
        return {"counts": await _counts(run["id"])}
    # every_update: every passing open ad, not only the due ones (a queue place moves as people register)
    run = await _job_run(ctx, "listing_status", {"status_due": False} if cfg.get("every_update") else {}, cfg)
    if await _empty(run):
        return {"state": "skipped", "note": "nothing due"}
    return await _agent_job(ctx, run, "listing_status_batch" if cfg.get("method") == "batch" else "listing_status")


async def analysis(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """Coordinates and the house analysis of the pipeline's passing homes (local), then their scores."""
    from findhome.rescore import refresh_rows

    rows = await listings(ctx)
    async with pool().connection() as conn:
        res = await refresh_rows(conn, ctx.bundle, rows, commit=True)
    return {"counts": {"listings": len(rows), **{k: res[k] for k in ("geocoded", "analysed", "failed", "scored")}}}


async def routes(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """Exact routes to your points for the pipeline's homes scoring ≥ min_score, then their new scores."""
    from findhome.routes_exact import compute_routes

    ids = [r["id"] for r in await listings(ctx)]
    async with pool().connection() as conn:
        res = await compute_routes(conn, ids, float(cfg.get("min_score", 0.70)), ctx.bundle)
        await conn.commit()
    return {"counts": {k: res[k] for k in ("candidates", "done", "calls", "skipped_budget")},
            **({"note": f"no route for {', '.join(res['failed'][:10])}"} if res["failed"] else {})}


async def score(ctx: Ctx, cfg: dict[str, Any]) -> dict[str, Any]:
    """Every listing of the pipeline scored under the current config."""
    from findhome.rescore import score_listings

    ids = [r["id"] for r in await listings(ctx)]
    async with pool().connection() as conn:
        res = await score_listings(conn, ids, ctx.bundle)
        await conn.commit()
    return {"counts": res}


STEP_FNS = {"scan": scan, "details": details, "pets": pets, "status": status, "analysis": analysis,
            "routes": routes, "score": score}
