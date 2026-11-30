"""The pipeline supervisor: runs one site's update, step after step, in the API process.

`start()` records a pipeline run (one at a time per site) and runs its steps in a background task: each enabled step
starts its own run (a scan run, an agent run, a job run, or work in the app), the supervisor waits for it to end and
records the outcome in `pipeline_runs.steps`, then starts the next step. Every run a step starts carries the pipeline
id. A failure keeps what the finished steps wrote, stops the site's next steps and fails the pipeline run with the
step and the reason; the next update's details step finds the listings this one left unread (new or missing data).
"""
from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

from psycopg.types.json import Jsonb

from findhome.core.db import pool
from findhome.pipeline.config import STEPS, site_pipeline

log = logging.getLogger(__name__)
POLL_S = 3.0                      # how often an agent step's run is looked at
STUCK_EXTRA_MIN = 10              # an agent step is stuck this long after its profile's timeout
_tasks: dict[str, asyncio.Task] = {}
_cancelled: set[str] = set()


class PipelineError(Exception):
    pass


class StepFailed(Exception):
    pass


class Cancelled(Exception):
    pass


@dataclass
class Ctx:
    """What a step needs: the pipeline run, its site, the config, when it started, and what it records."""
    pid: str
    slug: str
    bundle: Any
    started_at: datetime
    step: str = ""
    record: dict[str, Any] = field(default_factory=dict)   # the running step's ids, shown and used by Cancel


StepFn = Callable[[Ctx, dict[str, Any]], Awaitable[dict[str, Any]]]


# ── records ────────────────────────────────────────────────
async def _set_step(pid: str, step: str, **values: Any) -> None:
    async with pool().connection() as conn:
        await conn.execute("""UPDATE pipeline_runs SET steps = jsonb_set(steps, %s, coalesce(steps->%s, '{}') || %s)
                              WHERE id = %s""", ([step], step, Jsonb(values), pid))
        await conn.commit()


async def _finish(pid: str, status: str, reason: str | None = None) -> None:
    async with pool().connection() as conn:
        await conn.execute("""UPDATE pipeline_runs SET status = %s, reason = %s, finished_at = clock_timestamp()
                              WHERE id = %s AND status = 'running'""", (status, reason, pid))
        await conn.commit()


async def link(table: str, run_id: Any, pid: str) -> None:
    """Put the pipeline id on a run a step started (scan_runs, agent_runs, job_runs)."""
    assert table in ("scan_runs", "agent_runs", "job_runs")
    async with pool().connection() as conn:
        await conn.execute(f"UPDATE {table} SET pipeline_run_id = %s WHERE id = %s", (pid, run_id))
        await conn.commit()


def now() -> str:
    return datetime.now(UTC).isoformat(timespec="seconds")


# ── start, run, cancel ─────────────────────────────────────
def updatable(bundle) -> list[str]:
    """The sites an update can run on: active, scanned, with a scan method (Update all takes them all)."""
    return [slug for slug, s in sorted(bundle.sites.items())
            if s.role != "origin" and s.status == "active" and (s.script_scan()[0] or s.browser_scan()[0])]


async def start(bundle, slug: str, trigger: str = "app", update_id: str | None = None) -> dict[str, Any]:
    """Start the site's pipeline; refused while one of the site's pipelines runs (with its progress)."""
    import psycopg

    site = bundle.sites.get(slug)
    if site is None:
        raise PipelineError(f"unknown site '{slug}'")
    if site.role == "origin" or site.status != "active":
        raise PipelineError(f"{slug}: only active, scanned sites have an update")
    settings = site_pipeline(bundle, slug)
    steps = {k: {"state": "waiting" if settings[k].get("on", True) else "off",
                 **({"note": "not part of this site's update: " + settings[k]["na"]} if settings[k].get("na") else {})}
             for k in STEPS}
    async with pool().connection() as conn:
        try:
            row = await (await conn.execute(
                """INSERT INTO pipeline_runs (site_slug, trigger, steps, settings, update_id) VALUES (%s, %s, %s, %s, %s)
                   RETURNING *""", (slug, trigger, Jsonb(steps), Jsonb(settings), update_id))).fetchone()
            await conn.commit()
        except psycopg.errors.UniqueViolation as exc:
            await conn.rollback()
            running = await (await conn.execute(
                "SELECT id, steps FROM pipeline_runs WHERE site_slug = %s AND status = 'running'", (slug,))).fetchone()
            now_ = next((k for k in STEPS if (running["steps"].get(k) or {}).get("state") == "running"), "starting")
            raise PipelineError(f"{slug} is already updating (pipeline {str(running['id'])[:8]}, step {now_})") from exc
    pid = str(row["id"])
    _tasks[pid] = asyncio.create_task(run(pid, bundle))
    _tasks[pid].add_done_callback(lambda _t: _tasks.pop(pid, None))
    return row


async def start_all(bundle, trigger: str = "app") -> dict[str, Any]:
    """Every updatable site's pipeline at once, under one update id. A site already updating is reported, not
    restarted. The sites run side by side: each in its own agents (Chrome tabs) or in the app."""
    import uuid

    update_id, started, skipped = str(uuid.uuid4()), [], []
    for slug in updatable(bundle):
        try:
            started.append(await start(bundle, slug, trigger, update_id))
        except PipelineError as exc:
            skipped.append({"site": slug, "reason": str(exc)})
    return {"update_id": update_id, "pipelines": started, "skipped": skipped}


async def run(pid: str, bundle) -> str:
    """Each enabled step in order; the first failure stops the rest. Returns the pipeline run's status."""
    from findhome.pipeline.steps import STEP_FNS

    async with pool().connection() as conn:
        row = await (await conn.execute("SELECT * FROM pipeline_runs WHERE id = %s", (pid,))).fetchone()
    settings, ctx = row["settings"], Ctx(pid, row["site_slug"], bundle, row["started_at"])
    status, reason, partial = "ok", None, False
    for i, step in enumerate(STEPS):
        cfg = settings.get(step) or {}
        if not cfg.get("on", True):
            continue
        if pid in _cancelled:
            status, reason = "cancelled", "cancelled before " + step
        if status != "ok":
            break
        ctx.step, ctx.record = step, {}
        await _set_step(pid, step, state="running", started_at=now())
        try:
            res = await STEP_FNS[step](ctx, cfg)
            partial = partial or res.get("state") == "partial"
            await _set_step(pid, step, finished_at=now(), **{"state": "done", **res, **ctx.record})
        except Cancelled:
            status, reason = "cancelled", f"cancelled during {step}"
            await _set_step(pid, step, state="cancelled", finished_at=now(), **ctx.record)
        except Exception as exc:  # noqa: BLE001 - a failed step stops the site's pipeline, never the app
            why = str(getattr(exc, "detail", None) or exc) or exc.__class__.__name__
            if not isinstance(exc, StepFailed):
                log.exception("pipeline %s: step %s failed", pid, step)
            status, reason = "failed", f"{step}: {why}"
            await _set_step(pid, step, state="failed", reason=why[:500], finished_at=now(), **ctx.record)
        if status != "ok":
            for rest in STEPS[i + 1:]:
                if (settings.get(rest) or {}).get("on", True):
                    await _set_step(pid, rest, state="not_run")
    if status == "failed":
        pending = await _pending(ctx)
        if pending:
            reason += f" · {pending} new listing(s) left for the next update's details step"
    _cancelled.discard(pid)
    final = "partial" if status == "ok" and partial else status
    await _finish(pid, final, reason)
    return final


async def cancel(pid: str) -> dict[str, Any]:
    """Stop a pipeline run: its running step's agent or job run is cancelled as the Runs page's Cancel does; the
    next steps do not start. A pipeline no task follows (the app restarted) is marked at once."""
    from findhome.agentrun import launcher
    from findhome.jobs import service

    async with pool().connection() as conn:
        row = await (await conn.execute("SELECT * FROM pipeline_runs WHERE id = %s", (pid,))).fetchone()
        if not row:
            raise PipelineError("unknown pipeline run")
        if row["status"] != "running":
            return {"status": row["status"], "note": "already finished"}
        if pid not in _tasks:
            await conn.execute("""UPDATE pipeline_runs SET status = 'cancelled', reason = 'cancelled (no supervisor)',
                                         finished_at = clock_timestamp() WHERE id = %s""", (pid,))
            await conn.commit()
            return {"status": "cancelled"}
        _cancelled.add(pid)
        running = next(((k, v) for k, v in row["steps"].items() if v.get("state") == "running"), None)
        if running:
            step = running[1]
            if step.get("agent_run"):
                await launcher.cancel_run(step["agent_run"])
            if step.get("job_run"):
                await service.cancel_run(conn, step["job_run"])
                await conn.commit()
    return {"status": "cancelling"}


async def reconcile_stale() -> int:
    """At startup: a pipeline run left `running` by a previous process has no supervisor any more: fail it."""
    async with pool().connection() as conn:
        rows = await (await conn.execute(
            """UPDATE pipeline_runs SET status = 'failed', reason = 'the app restarted during this update',
                      finished_at = clock_timestamp() WHERE status = 'running' AND NOT (id = ANY(%s)) RETURNING id""",
            ([*_tasks],))).fetchall()
        await conn.commit()
    return len(rows)


# ── helpers for the steps ──────────────────────────────────
async def wait_agent(ctx: Ctx, agent_run_id: str, profile: str) -> dict[str, Any]:
    """Wait for an agent run to end (the launcher's follower or the watchdog marks it) and for its process to exit:
    `run close` marks the run before the agent's last turn, and the final cost lands when the process ends. Fails the
    step when the run failed, or when it has not ended STUCK_EXTRA_MIN after its profile's timeout; Cancel stops it."""
    from findhome.agentrun import launcher

    ctx.record["agent_run"] = agent_run_id
    await _set_step(ctx.pid, ctx.step, agent_run=agent_run_id)
    prof = ctx.bundle.agent.profiles.get(profile)
    limit = ((prof.timeout_min if prof else 60) + STUCK_EXTRA_MIN) * 60
    t0 = asyncio.get_running_loop().time()
    while True:
        async with pool().connection() as conn:
            r = await (await conn.execute("SELECT status, summary, cost_usd FROM agent_runs WHERE id = %s",
                                          (agent_run_id,))).fetchone()
        if r and r["status"] not in ("running", "waiting") and not launcher.following(agent_run_id):
            break
        if ctx.pid in _cancelled:
            await launcher.cancel_run(agent_run_id)
            raise Cancelled()
        if asyncio.get_running_loop().time() - t0 > limit:
            await launcher.cancel_run(agent_run_id)
            raise StepFailed(f"stuck: the agent run did not end within {limit // 60} min")
        await asyncio.sleep(POLL_S)
    async with pool().connection() as conn:                   # the final cost, saved when the process ended
        r = await (await conn.execute("SELECT status, summary, cost_usd FROM agent_runs WHERE id = %s",
                                      (agent_run_id,))).fetchone()
    cost = float(r["cost_usd"]) if r["cost_usd"] is not None else None
    ctx.record["cost_usd"] = round((ctx.record.get("cost_usd") or 0) + (cost or 0), 4)
    if r["status"] == "cancelled":
        raise Cancelled()
    if r["status"] not in ("ok", "partial"):
        raise StepFailed(f"agent run {r['status']}" + (f": {r['summary'][:300]}" if r["summary"] else ""))
    return {"agent_status": r["status"], "summary": (r["summary"] or "")[:500]}


async def listings(ctx: Ctx) -> list[dict]:
    """The pipeline's listings: on its site, seen or changed since the pipeline started; not archived."""
    async with pool().connection() as conn:
        return await (await conn.execute(
            """SELECT l.* FROM listings l WHERE l.status <> 'archived' AND EXISTS (
                   SELECT 1 FROM listing_sources ls WHERE ls.listing_id = l.id AND ls.site_slug = %s
                   AND (ls.last_seen_at >= %s OR l.last_changed_at >= %s))""",
            (ctx.slug, ctx.started_at, ctx.started_at))).fetchall()


async def _pending(ctx: Ctx) -> int:
    """New listings of this pipeline whose page was never read (the next update's details step reads them)."""
    async with pool().connection() as conn:
        r = await (await conn.execute(
            """SELECT count(*) AS n FROM listings l WHERE NOT (l.attributes ? 'details_checked_at') AND EXISTS (
                   SELECT 1 FROM listing_sources ls WHERE ls.listing_id = l.id AND ls.site_slug = %s
                   AND ls.first_seen_at >= %s)""", (ctx.slug, ctx.started_at))).fetchone()
    return int(r["n"])

