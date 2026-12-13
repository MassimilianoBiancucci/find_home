"""findhome — the CLI agents, VS Code tasks and you use to drive the app.

Token rules: short ids (L-XXXX), compact fixed-format output, --json for scripts, raw pages
never printed. Everything except `db`, `config validate|show|hash|schema`, `run new` and
`serve` talks to the local API (FINDHOME_API, default http://127.0.0.1:8200).
"""
from __future__ import annotations

import asyncio
import json
import os
import sys
from datetime import UTC, datetime
from pathlib import Path
from typing import Optional

import typer

from findhome.cli.client import Api

app = typer.Typer(help=__doc__, no_args_is_help=True, add_completion=False, pretty_exceptions_enable=False)
db_app = typer.Typer(help="Database migrations.", no_args_is_help=True)
config_app = typer.Typer(help="Validate and inspect the YAML configs.", no_args_is_help=True)
listings_app = typer.Typer(help="List, show, change status, give feedback.", no_args_is_help=True)
digest_app = typer.Typer(help="Token-lean digests for agents.", no_args_is_help=True)
ingest_app = typer.Typer(help="Write listings/evaluations from JSON files (agent write path).", no_args_is_help=True)
site_app = typer.Typer(help="Site registry tools.", no_args_is_help=True)
run_app = typer.Typer(help="Agent run folders (scratchpads).", no_args_is_help=True)
scores_app = typer.Typer(help="Scores.", no_args_is_help=True)
geo_app = typer.Typer(help="Build the map's geodata under data/geo/ (zones, POIs, transit).", no_args_is_help=True)
area_app = typer.Typer(help="The search area (Map → Area): zones, weights, checks.", no_args_is_help=True)
connectivity_app = typer.Typer(help="Zone × point commute matrix (Map → Connectivity).", no_args_is_help=True)
zone_app = typer.Typer(help="Zone analysis (Map → Zone): walking / cycling heatmaps.", no_args_is_help=True)
jobs_app = typer.Typer(help="Jobs (Jobs page): list them; the agent protocol next / submit.", no_args_is_help=True)
for name, sub in (("db", db_app), ("config", config_app), ("listings", listings_app), ("digest", digest_app),
                  ("ingest", ingest_app), ("site", site_app), ("run", run_app), ("scores", scores_app),
                  ("geo", geo_app), ("area", area_app), ("connectivity", connectivity_app), ("zone", zone_app),
                  ("jobs", jobs_app)):
    app.add_typer(sub, name=name)

STATE = {"json": False, "api": None}


@app.callback()
def main(json_out: bool = typer.Option(False, "--json", help="Machine-readable output."),
         api: Optional[str] = typer.Option(None, "--api", envvar="FINDHOME_API", help="API base URL.")):
    STATE["json"], STATE["api"] = json_out, api


def _api() -> Api:
    return Api(STATE["api"])


def _out(data, text: str | None = None) -> None:
    if STATE["json"] or text is None:
        typer.echo(json.dumps(data, indent=2, ensure_ascii=False, default=str))
    else:
        typer.echo(text)


# ── db ──────────────────────────────────────────────────────
@db_app.command("migrate")
def db_migrate(check: bool = typer.Option(False, "--check", help="Exit 1 if migrations are pending.")):
    """Apply pending SQL migrations (backend/migrations)."""
    from findhome.core.settings import get_settings
    from findhome.db.migrate import migrate, status

    url = get_settings().database_url
    if check:
        st = status(url)
        if st.pending or st.changed:
            typer.echo(f"pending: {st.pending or '-'} changed: {st.changed or '-'}")
            raise typer.Exit(1)
        typer.echo(f"up to date ({len(st.applied)} applied)")
        return
    done = migrate(url)
    typer.echo(f"applied: {', '.join(done)}" if done else "nothing to apply")


# ── config ──────────────────────────────────────────────────
@config_app.command("validate")
def config_validate():
    """Validate every config/*.yaml and sites/*/site.yaml (schemas + cross-file checks)."""
    from findhome.config.loader import ConfigError, load_all

    try:
        warnings = load_all().warnings
    except ConfigError as exc:
        typer.secho(f"{len(exc.errors)} problem(s):", fg="red")
        for e in exc.errors:
            typer.echo(f"  - {e}")
        raise typer.Exit(1) from exc
    for w in warnings:
        typer.secho(f"  ! {w}", fg="yellow")
    typer.secho("config valid" + (f" ({len(warnings)} warning(s))" if warnings else ""), fg="green")


@config_app.command("hash")
def config_hash():
    """Print the config hash that scores are stored under."""
    from findhome.config.loader import load_all

    typer.echo(load_all().config_hash)


@config_app.command("show")
def config_show(name: str):
    """Print one config file as JSON (after validation)."""
    from findhome.config.loader import load_all

    b = load_all()
    _out(b.raw[name] if name in b.raw else b.sites[name].model_dump())


@config_app.command("schema")
def config_schema(which: str = typer.Argument("ingest", help="ingest"),
                  markdown: bool = typer.Option(False, "--markdown")):
    """Print the agent → app contract (ListingIn, EvaluationIn) as JSON Schema or Markdown."""
    from findhome.domain.models import EvaluationIn, ListingIn, SourceIn

    models = {"ListingIn": ListingIn, "SourceIn": SourceIn, "EvaluationIn": EvaluationIn}
    if not markdown:
        _out({k: m.model_json_schema() for k, m in models.items()})
        return
    lines = ["<!-- generated by `findhome config schema ingest --markdown`; do not edit -->"]
    for name, model in models.items():
        lines += [f"\n### {name}\n", "| Field | Type | Required | Description |", "|---|---|---|---|"]
        for fname, f in model.model_fields.items():
            ann = str(f.annotation).replace("typing.", "").replace("<class '", "").replace("'>", "")
            ann = ann.replace("findhome.domain.models.", "").replace("|", "\\|")
            lines.append(f"| `{fname}` | {ann} | {'yes' if f.is_required() else ''} | {f.description or ''} |")
    from findhome.domain.attributes import attribute_summary

    lines += ["\n### ListingIn.attributes: fixed keys\n",
              ("Checked at ingest; any other key is free. Keep the raw wording next to a parsed value "
               "(`guaranteed_raw`, `notice_raw`, `move_in_raw`). `?` = may be null.\n"), "| Key | Shape |", "|---|---|"]
    for key, shape in attribute_summary().items():
        cell = shape.replace("|", "\\|")
        lines.append(f"| `{key}` | `{cell}` |")
    typer.echo("\n".join(lines))


# ── serve ───────────────────────────────────────────────────
@app.command()
def serve(port: int = 8200, reload: bool = False):
    """Run the API without the debugger (for headless agent runs)."""
    import uvicorn

    uvicorn.run("findhome.api.main:app", host="127.0.0.1", port=port, reload=reload)


# ── update ──────────────────────────────────────────────────
def _pipeline_line(p: dict) -> str:
    steps = " → ".join(f"{k} {(p['steps'].get(k) or {}).get('state', '?')}" for k in
                       ("scan", "details", "pets", "status", "analysis", "routes", "score"))
    return f"{p['site_slug']} {str(p['id'])[:8]} {p['status']}: {steps}" + (f"\n  {p['reason']}" if p.get("reason") else "")


@app.command()
def update(site: Optional[str] = typer.Argument(None, help="Site slug (or --all)"),
           all_: bool = typer.Option(False, "--all", help="Every active site at once (Update all)"),
           wait: bool = typer.Option(False, "--wait", help="Follow it until it ends (one line per change)")):
    """Run a site's update pipeline (scan → details → pets → status → analysis → routes → score, as its site.yaml
    says), or every site's at once with --all. Prints the pipeline ids; --wait follows them."""
    import time

    api = _api()
    if all_ or site in ("all", "--all"):
        res = api.post("/api/update-all", {})
        ids = [p["id"] for p in res["pipelines"]]
        typer.echo(f"update {res['update_id']}: " + ", ".join(p["site_slug"] for p in res["pipelines"]) + " started"
                   + "".join(f"\n  skipped {s['site']}: {s['reason']}" for s in res["skipped"]))
    elif site:
        ids = [api.post(f"/api/sites/{site}/update", {})["pipeline"]["id"]]
        typer.echo(f"{site}: pipeline {ids[0]} started")
    else:
        typer.secho("give a site slug or --all", fg="red")
        raise typer.Exit(2)
    last: dict[str, str] = {}
    while wait and ids:
        running = False
        for pid in ids:
            p = api.get(f"/api/pipelines/{pid}")
            line = _pipeline_line(p)
            if line != last.get(pid):
                typer.echo(line)
                last[pid] = line
            running = running or p["status"] == "running"
        if not running:
            break
        time.sleep(5)


# ── scan ────────────────────────────────────────────────────
@app.command()
def scan(site: str = typer.Argument(..., help="Site slug or --all"),
         dry_run: bool = typer.Option(False, "--dry-run", help="Fetch and parse, do not store."),
         max_pages: Optional[int] = typer.Option(None, "--max-pages"),
         refresh_details: bool = typer.Option(False, "--refresh-details",
                                              help="Read the pages of passing listings again (after a parser fix).")):
    """Scripted scan (api/http) of a site: fetch → normalize → dedupe → ingest. One line per site."""
    res = _api().post("/api/scans", {"site": "all" if site in ("--all", "all") else site, "dry_run": dry_run,
                                     "max_pages": max_pages, "refresh_details": refresh_details,
                                     "trigger": "agent" if os.environ.get("FINDHOME_AGENT_RUN_ID") else "cli"})
    _out(res, "\n".join(r["line"] for r in res["results"]) or "no active sites")


# ── ingest ──────────────────────────────────────────────────
def _load_json(path: Path) -> object:
    return json.loads(sys.stdin.read() if str(path) == "-" else path.read_text(encoding="utf-8"))


@ingest_app.command("listings")
def ingest_listings(file: Path = typer.Option(..., "--file", "-f", help="JSON list of ListingIn (or {listings:[...]}); - for stdin"),
                    source: Optional[str] = typer.Option(None, "--source", help="Override source.method: agent_browser|manual"),
                    parser: Optional[str] = typer.Option(None, "--parser", help="Site slug whose scanner.py converts raw site items (e.g. qasa extract.js output)"),
                    run: Optional[str] = typer.Option(None, "--run", envvar="FINDHOME_AGENT_RUN_ID",
                                                      help="Agent run / batch id: calls with the same id fill one scan run per site")):
    """Ingest listings (agent browser scans, manual adds). See `findhome config schema ingest --markdown`."""
    data = _load_json(file)
    items = data["listings"] if isinstance(data, dict) and "listings" in data else data
    if isinstance(items, dict) and "docs" in items:      # output of a site's extract.js
        items = items["docs"]
    if parser:
        convert = _site_parser(parser)
        items = [convert(raw).model_dump(mode="json", exclude_none=True) for raw in items]
    if source:
        for it in items:
            it.setdefault("source", {})["method"] = source
    if not run and source == "agent_browser":
        run = f"cli:{datetime.now(UTC):%Y%m%dT%H%M%S}"
    res = _api().post("/api/ingest/listings", {"listings": items, "run": run})
    lines = [f"created {res['created']} · updated {res['updated']} · unchanged {res['unchanged']} · duplicate {res['duplicate']}"]
    lines += [f"  {i['short_id']} {i['outcome']} ({i['external_id']})" for i in res["items"] if i["outcome"] != "unchanged"]
    _out(res, "\n".join(lines))


def _site_parser(slug: str):
    """The site's raw-item → ListingIn function from sites/<slug>/scanner.py (`to_listing`)."""
    import importlib.util

    from findhome.core.paths import sites_dir

    path = sites_dir() / slug / "scanner.py"
    if not path.exists():
        typer.secho(f"no parser: {path} does not exist", fg="red")
        raise typer.Exit(1)
    spec = importlib.util.spec_from_file_location(f"findhome_site_{slug.replace('-', '_')}", path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    if not hasattr(mod, "to_listing"):
        typer.secho(f"{path} has no to_listing(raw) function", fg="red")
        raise typer.Exit(1)
    return mod.to_listing


@ingest_app.command("inbox")
def ingest_inbox():
    """Import inbox/*.json now (files written by agents that cannot reach the API)."""
    res = _api().post("/api/inbox/import")
    _out(res, "\n".join(f"{r['file']}: " + (f"ERROR {r['error']}" if "error" in r else
                         f"{r['created']} new, {r['updated']} changed, {r['unchanged']} unchanged, {r['duplicate']} dup")
                         for r in res["results"]) or "inbox empty")


@ingest_app.command("evaluations")
def ingest_evaluations(file: Path = typer.Option(..., "--file", "-f", help="JSON list of EvaluationIn; - for stdin")):
    """Store agent evaluations (pros, cons, landlord questions, extracted facts)."""
    data = _load_json(file)
    items = data["evaluations"] if isinstance(data, dict) else data
    run_id = os.environ.get("FINDHOME_AGENT_RUN_ID")
    for it in items:
        if run_id:
            it.setdefault("agent_run_id", run_id)
    res = _api().post("/api/ingest/evaluations", {"evaluations": items})
    _out(res, f"stored {len(res['results'])} evaluation(s)")


# ── listings ────────────────────────────────────────────────
@listings_app.command("list")
def listings_list(status: Optional[str] = None, kind: Optional[str] = None, q: Optional[str] = None,
                  limit: int = 20, hide_rejected: bool = typer.Option(False, "--hide-rejected"),
                  since: Optional[str] = None):
    """Top listings by score: one short row each."""
    res = _api().get("/api/listings", status=status, kind=kind, q=q, limit=limit, since=since,
                     include_rejected=str(not hide_rejected).lower())
    rows = []
    for r in res["items"]:
        sc = f"{float(r['score']):.2f}" if r.get("score") is not None else ("REJ " if r.get("rejected_by") else "  ? ")
        rows.append(f"{r['short_id']} {sc} {r['status']:<11} {r.get('rooms_rok') or '?'}rok "
                    f"{r.get('size_m2') or '?'}m² {r.get('rent_sek') or '?'}kr pets:{r['pet_status']:<7} "
                    f"{(r.get('area') or r.get('address_raw') or '')[:30]}")
    _out(res, "\n".join(rows) or "no listings")


@listings_app.command("location")
def listings_location(short_id: Optional[str] = typer.Argument(None, help="one listing; omit with --all"),
                      all_listings: bool = typer.Option(False, "--all", help="every listing with coordinates")):
    """House analysis from the exact address (walks, house indices, station estimate). Local data only, no API calls;
    --all warms the cache for the house page."""
    api = _api()
    if not all_listings:
        if not short_id:
            typer.secho("give a short id or --all", fg="red", err=True)
            raise typer.Exit(2)
        r = api.get(f"/api/listings/{short_id}/location")
        lines = [f"{short_id} · {r['zone']['name']}: transport {r['transport']} · services {r['services']} · combined {r['combined']}"]
        lines += [f"  {i['text']}" for i in r["insights"]["sets"] + r["insights"]["points"]]
        _out(r, "\n".join(lines))
        return
    items = api.get("/api/listings", limit=1000)["items"]
    done = failed = 0
    for it in items:
        if it.get("lat") is None:
            continue
        try:
            api.get(f"/api/listings/{it['short_id']}/location")
            done += 1
        except Exception as exc:  # noqa: BLE001 - report and go on (outside every zone, missing data)
            failed += 1
            typer.echo(f"{it['short_id']}: {exc}")
    _out({"done": done, "failed": failed}, f"house analysis ready for {done} listings ({failed} failed)")


@listings_app.command("show")
def listings_show(short_id: str):
    """Full digest of one listing (same as `digest listing --fields full`)."""
    typer.echo(_api().get(f"/api/digest/listing/{short_id}", full="true"))


@listings_app.command("status")
def listings_status(short_id: str, status: str, note: Optional[str] = None,
                    actor: str = typer.Option("user", help="user|agent")):
    """Move a listing in the pipeline (statuses from config/tags.yaml)."""
    res = _api().post(f"/api/listings/{short_id}/status", {"status": status, "note": note, "actor": actor})
    _out(res, f"{res['short_id']}: {res['from']} → {res['to']}")


@listings_app.command("feedback")
def listings_feedback(short_id: str, polarity: str = typer.Argument(..., help="like|dislike|neutral"),
                      tags: str = typer.Option("", "--tags", help="Comma-separated tags from config/tags.yaml"),
                      note: Optional[str] = None, actor: str = "user"):
    """Record like/dislike with reason tags (they feed the history digest)."""
    res = _api().post(f"/api/listings/{short_id}/feedback", {
        "polarity": polarity, "tags": [t for t in tags.split(",") if t], "note": note, "actor": actor})
    _out(res, f"{res['short_id']}: feedback stored")


@listings_app.command("exists")
def listings_exists(site: str, ref: str):
    """Is this site item already known? (by external id or URL) — check before evaluating."""
    res = _api().get("/api/listings/exists", site=site, ref=ref)
    _out(res, f"yes {res['short_id']} {res['status']}" if res["exists"] else "no")


# ── digest ──────────────────────────────────────────────────
@digest_app.command("listing")
def digest_listing(short_ids: list[str], fields: str = typer.Option("core", "--fields", help="core|full")):
    """~150 tokens per listing: size, rent, pets, contract, commute, score, status, tags."""
    api = _api()
    typer.echo("\n\n".join(api.get(f"/api/digest/listing/{s}", full=str(fields == "full").lower()) for s in short_ids))


@digest_app.command("history")
def digest_history(since: Optional[str] = typer.Option(None, help="ISO timestamp: list new/changed since"),
                   out: Optional[Path] = typer.Option(None, "--out", help="Also write to this file")):
    """What has been seen, liked, rejected and is in progress. Agents read this first."""
    text = _api().get("/api/digest/history", since=since)
    if out:
        out.parent.mkdir(parents=True, exist_ok=True)
        out.write_text(text, encoding="utf-8")
    typer.echo(text)


# ── commute & geocode & scores ──────────────────────────────
@app.command()
def commute(short_ids: list[str], provider: Optional[str] = None, budget: Optional[int] = None,
            dry_run: bool = typer.Option(False, "--dry-run", help="Count provider calls and cost, call nothing.")):
    """Commute matrix: listing ↔ every point/trip/window/mode, cached, within the call budget."""
    api = _api()
    res = api.post("/api/commute/compute", {"short_ids": short_ids, "budget": budget, "dry_run": dry_run,
                                            "provider": provider})
    lines = [f"budget {res['budget_used']}/{res['budget_max']} · providers: "
             + ", ".join(f"{k}={v}" for k, v in res["providers"].items())]
    for sid, r in res["results"].items():
        if "error" in r:
            lines.append(f"{sid}: {r['error']}")
            continue
        by = ", ".join(f"{k} {v}" for k, v in r["by_provider"].items())
        head = (f"{sid}: {r['requests']} requests, {r['cached']} cached, {r['calls']} "
                f"{'would call' if dry_run else 'calls'}{f' ({by})' if by else ''}, {r['estimated']} estimated (haversine)")
        if dry_run and r.get("estimated_cost_usd"):
            head += f", est. cost ${r['estimated_cost_usd']}"
        if r.get("skipped_budget"):
            head += f", {r['skipped_budget']} skipped (budget)"
        if r.get("prefiltered"):
            head += f", prefiltered: {', '.join(r['prefiltered'])}"
        if r.get("missing_coords"):
            head += f", no coords: {', '.join(r['missing_coords'])}"
        if r.get("last_error"):
            head += f"\n  last error: {r['last_error']}"
        lines.append(head)
        if not dry_run:
            for c in api.get(f"/api/commute/{sid}")["items"]:
                lines.append(f"  {c['point_id']} {'→' if c['direction'] == 'to_point' else '←'} {c['window_label']} "
                             f"({c['day_type']}, {c['mode']}): median {c['median_min']}′ p90 {c['p90_min']}′ "
                             f"worst {c['worst_min']}′ [{c['provider']}, {len(c['samples'])} slots]")
    _out(res, "\n".join(lines))


@scores_app.command("recompute")
def scores_recompute(short_ids: list[str] = typer.Argument(None)):
    """Recompute scores under the current config hash."""
    res = _api().post("/api/scores/recompute", {"short_ids": short_ids or None})
    _out(res, f"scored {res['scored']} ({res['rejected']} rejected by hard filters) · config {res['config_hash']}")


# ── site ────────────────────────────────────────────────────
@site_app.command("probe")
def site_probe(url: str, slug: str = typer.Option(..., "--slug"), name: Optional[str] = None,
               browser: bool = typer.Option(False, "--browser", help="Also load with headless Playwright and record JSON XHR calls")):
    """Inspect a site page (no LLM): data signals, embedded JSON, API calls, robots → recommended fetch method."""
    from findhome.scanning.probe import probe, write_outputs

    rep = asyncio.run(probe(url, browser))
    files = write_outputs(rep, slug, name)
    _out({"recommendation": rep.recommendation, **files},
         f"recommended fetch.method: {rep.recommendation}\n" + "\n".join(f"  wrote {k}: {v}" for k, v in files.items()))


@site_app.command("list")
def site_list():
    """Registry status of every site."""
    res = _api().get("/api/sites")
    _out(res, "\n".join(f"{s['slug']:<22} {s['status']:<10} method={s['method'] or '-':<13} "
                        f"last scan {s['last_scan_at'] or '-'}" for s in res["items"]))


# ── jobs ────────────────────────────────────────────────────
@jobs_app.command("list")
def jobs_list():
    """Every job with its last execution."""
    res = _api().get("/api/jobs")
    _out(res, "\n".join(f"{j['key']:<18} {j['kind']:<6} runs {j['runs']:<4} last "
                         f"{(j['last_run'] or {}).get('status', '-')}" for j in res["items"]))


@jobs_app.command("next")
def jobs_next(job_run: str = typer.Argument(..., help="The job run id from your prompt (job_run=<id>)"),
              batch: Optional[int] = typer.Option(None, "--batch", help="Up to N listings at once (pet_text: each "
                                                                         "with its stored description)")):
    """The next listing of a job run for you to check (nothing left → 'done')."""
    if batch:
        items = _api().post(f"/api/job-runs/{job_run}/next?batch={int(batch)}")["items"]
        if not items:
            _out({"items": []}, "done: no listing left in this job run")
            return
        _out({"items": items}, "\n\n".join(
            f"=== {it['short_id']}  {it['title'] or ''} · {it['area'] or ''}\n{it.get('description') or '(no text)'}"
            for it in items) + f"\n\n{items[-1]['left_after_this']} more after these")
        return
    item = _api().post(f"/api/job-runs/{job_run}/next")["item"]
    if not item:
        _out({"item": None}, "done: no listing left in this job run")
        return
    _out({"item": item}, "\n".join([
        f"{item['short_id']}  {item['title'] or ''} · {item['area'] or ''}",
        f"  open: {item['urls'][0] if item['urls'] else '(no URL)'}",
        f"  site: {item['sites'][0] if item['sites'] else '-'}",
        *([f"  {item['why']}"] if "missing" in item or "ad_status" in item else [
            f"  now: pets {item['current']['pet_status']} ({item['current']['pet_source'] or 'no source'}): "
            f"{item['current']['pet_evidence'] or '-'}"]),
        f"  {item['left_after_this']} more after this one"]))


@jobs_app.command("batch-script")
def jobs_batch_script(job_run: str = typer.Argument(..., help="The job run id from your prompt (job_run=<id>)")):
    """Write the batch read script of a job run to runs/batch/<job_run>.js and print the page to open first."""
    from findhome.core.paths import repo_root

    run = os.environ.get("FINDHOME_AGENT_RUN_ID")
    if not run:
        typer.secho("FINDHOME_AGENT_RUN_ID is not set (the app sets it for runs it starts)", fg="red")
        raise typer.Exit(2)
    res = _api().get(f"/api/job-runs/{job_run}/batch-script", run=run)
    path = repo_root() / "runs" / "batch" / f"{job_run}.js"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(res["script"], encoding="utf-8")
    _out({k: v for k, v in res.items() if k != "script"} | {"file": str(path.relative_to(repo_root()))},
         f"file: runs/batch/{job_run}.js\nopen: {res['open']}\n{res['pages']} {res['kind']} pages on {res['site']}")


@jobs_app.command("site-login")
def jobs_site_login(job_run: str = typer.Argument(..., help="The job run id from your prompt (job_run=<id>)")):
    """Write the login script of a job run's site to runs/login/<job_run>.js and print the page to open first. The
    script logs Chrome in with your email login (config/site_logins.env); it holds a one-time code, never the password.
    One per job run."""
    from urllib.parse import quote

    from findhome.core.paths import repo_root

    run = os.environ.get("FINDHOME_AGENT_RUN_ID")
    if not run:
        typer.secho("FINDHOME_AGENT_RUN_ID is not set (the app sets it for runs it starts)", fg="red")
        raise typer.Exit(2)
    res = _api().post(f"/api/job-runs/{job_run}/site-login?run={quote(run)}")
    path = repo_root() / "runs" / "login" / f"{job_run}.js"
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(res["script"], encoding="utf-8")
    _out({k: v for k, v in res.items() if k != "script"} | {"file": str(path.relative_to(repo_root()))},
         f"file: runs/login/{job_run}.js\nopen: {res['open']}\nlogin page: {res['origin']}")


@jobs_app.command("post-detail")
def jobs_post_detail(job_run: str, site: str = typer.Option(..., "--site"), url: str = typer.Option(..., "--url"),
                     doc_file: Path = typer.Option(..., "--doc-file", help="the script's doc saved as JSON"),
                     kind: str = typer.Option("detail", "--kind", help="detail (detail_extract.js) | status "
                                                                       "(status_check.js)")):
    """Fallback when the page could not post its data itself (local network access not allowed, app down): send the
    output of detail_extract.js or status_check.js for one listing page."""
    if kind not in ("detail", "status"):
        typer.secho("--kind must be detail or status", fg="red")
        raise typer.Exit(2)
    run = os.environ.get("FINDHOME_AGENT_RUN_ID")
    if not run:
        typer.secho("FINDHOME_AGENT_RUN_ID is not set (the app sets it for runs it starts)", fg="red")
        raise typer.Exit(2)
    doc = json.loads(doc_file.read_text(encoding="utf-8"))
    res = _api().post("/api/inbox/raw", {"kind": kind, "site": site, "run": run, "job_run": job_run, "url": url,
                                         "doc": doc.get("doc", doc)})
    _out(res, f"{res.get('short_id')}: {res.get('outcome')}" + (f" ({res['status']})" if res.get("status") else "")
         + (f"; still missing: {', '.join(res['missing'])}" if res.get("missing") else ""))


@jobs_app.command("submit")
def jobs_submit(job_run: str, short_id: str,
                pet: Optional[str] = typer.Option(None, "--pet", help="yes | no | ask | unknown (pet check jobs)"),
                evidence: Optional[str] = typer.Option(None, "--evidence", help="The exact pet sentence from the page"),
                url: Optional[str] = typer.Option(None, "--url", help="The page you read"),
                fields_file: Optional[Path] = typer.Option(
                    None, "--fields-file", help="Details jobs: JSON {fields: {...}, evidence: {field: quote}, page_url}"),
                gone: bool = typer.Option(False, "--gone", help="Details jobs: the ad no longer exists")):
    """Pet check: record what the page says about pets (quote it). Details job: record the values you read in the
    page's free text, each with its quote (--fields-file), or that the ad is gone (--gone)."""
    if fields_file or gone:
        spec = json.loads(fields_file.read_text(encoding="utf-8")) if fields_file else {}
        body = {"short_id": short_id, "fields": spec.get("fields") or {}, "field_evidence": spec.get("evidence") or {},
                "url": spec.get("page_url") or url, "gone": gone}
        res = _api().post(f"/api/job-runs/{job_run}/submit", body)
        _out(res, f"{res['short_id']}: " + ("gone" if gone else f"changed {', '.join(res.get('changed') or []) or 'nothing'}"
             + (f"; still missing: {', '.join(res['missing'])}" if res.get("missing") else "")))
        return
    if not pet:
        typer.secho("give --pet (pet check) or --fields-file / --gone (details job)", fg="red")
        raise typer.Exit(2)
    res = _api().post(f"/api/job-runs/{job_run}/submit",
                      {"short_id": short_id, "pet": pet, "evidence": evidence, "url": url})
    _out(res, f"{res['short_id']}: {res['outcome']}" + (f" ({res['note']})" if res.get("note") else ""))


# ── run ─────────────────────────────────────────────────────
@run_app.command("new")
def run_new(profile: str = typer.Argument("manual"), prompt_file: str = "",
            kind: str = typer.Option("other", help="scan | job | onboarding | evaluate | other"),
            site: Optional[str] = typer.Option(None, help="Site slug the run works on")):
    """Create runs/<ts>-<profile>/ with scratchpad + history digest; prints the folder.
    Export FINDHOME_RUN_DIR and FINDHOME_AGENT_RUN_ID from the output for later commands."""
    from findhome.agentrun.rundir import new_run_dir
    from findhome.core.paths import repo_root

    path = new_run_dir(profile, prompt_file, started_by="cli")
    api = _api()
    try:
        (path / "context" / "history_digest.md").write_text(api.get("/api/digest/history"), encoding="utf-8")
        run_id = api.post("/api/agent-runs/register", {
            "profile": profile, "run_dir": str(path.relative_to(repo_root())), "kind": kind, "site": site,
            "session_id": os.environ.get("CLAUDE_CODE_SESSION_ID")})["id"]
    except typer.Exit:
        run_id = ""
    (path / ".run_id").write_text(run_id)
    _out({"run_dir": str(path), "run_id": run_id},
         f"FINDHOME_RUN_DIR={path}\nFINDHOME_AGENT_RUN_ID={run_id}")


@run_app.command("attach")
def run_attach(run_id: str = typer.Argument(..., help="The run id the app put in your prompt (run=<id>)")):
    """Mark a run the app registered (VS Code launcher) as started by this session; prints its folder."""
    from findhome.core.paths import repo_root

    res = _api().post(f"/api/agent-runs/{run_id}/attach", {"session_id": os.environ.get("CLAUDE_CODE_SESSION_ID")})
    path = repo_root() / res["run_dir"]
    if path.is_dir():
        (path / ".run_id").write_text(run_id)
    _out({**res, "run_dir": str(path)}, f"FINDHOME_RUN_DIR={path}\nFINDHOME_AGENT_RUN_ID={run_id}")


@run_app.command("backfill-inbox")
def run_backfill_inbox():
    """Record runs for past browser scans in inbox/processed that have none (safe to run twice)."""
    res = _api().post("/api/runs/backfill-inbox")
    _out(res, "\n".join(f"{r['site']}: {r['files']} files, {r['seen']} seen, {r['linked']} sources linked "
                         f"({r['new']} new) → scan run {r['scan_run_id'][:8]}" for r in res["results"])
         or "nothing to backfill")


@run_app.command("close")
def run_close(run_dir: Optional[Path] = typer.Option(None, envvar="FINDHOME_RUN_DIR"),
              run: Optional[str] = typer.Option(None, "--run", envvar="FINDHOME_AGENT_RUN_ID", help="Agent run id"),
              summary: Optional[str] = typer.Option(None, "--summary",
                                                    help="Handover text (default: the scratchpad's Handover section)"),
              outcome: str = typer.Option(..., "--outcome",
                                          help="ok: the task is done · partial: part of it · failed: nothing useful "
                                               "(blocked, refused, browser not connected)")):
    """Store the handover (the scratchpad's Handover section, or --summary) and your verdict on the run."""
    if outcome not in ("ok", "partial", "failed"):
        typer.secho("--outcome must be ok, partial or failed", fg="red")
        raise typer.Exit(1)
    if summary is None:
        if not run_dir:
            typer.secho("no handover: pass --summary, or --run-dir / FINDHOME_RUN_DIR with a scratchpad", fg="red")
            raise typer.Exit(1)
        text = (run_dir / "scratchpad.md").read_text(encoding="utf-8")
        summary = text.split("## Handover", 1)[-1].strip()
    if not run and run_dir and (run_dir / ".run_id").exists():
        run = (run_dir / ".run_id").read_text().strip()
    if run:
        _api().patch(f"/api/agent-runs/{run}", {"summary": summary, "outcome": outcome})
    typer.echo(f"closed {run or (run_dir.name if run_dir else '?')} as {outcome}: {len(summary)} chars of handover stored")


@app.command()
def geocode(address: str, refresh: bool = typer.Option(False, "--refresh", help="Drop the cached answer first.")):
    """Geocode through the app's cached path (the same one the map and commute use)."""
    r = _api().get("/api/geocode", q=address, refresh=str(refresh).lower())
    hit = r["result"]
    src = "cache" if r["cached"] else "provider"
    text = (f"{hit['lat']:.5f}, {hit['lon']:.5f}  {hit.get('display') or ''} [{src}]" if hit
            else f"not found [{src}] (sent: {r['sent']})")
    _out(r, text)


# ── geo ─────────────────────────────────────────────────────
@geo_app.command("fetch")
def geo_fetch(dataset: str = typer.Argument(..., help="zones | poi | transit | network | timetable | buildings"),
              category: Optional[list[str]] = typer.Option(None, "--category", "-c", help="poi: only these categories"),
              kommun: Optional[list[str]] = typer.Option(None, "--kommun", "-k", help="network, buildings: only these SCB codes"),
              refresh: bool = typer.Option(False, "--refresh", help="network: query Overpass even if a raw answer is fresh")):
    """Download and build one dataset into data/geo/ (runs locally, no API needed)."""
    from findhome.config.loader import load_all

    b = load_all()
    if dataset == "poi":
        from findhome.geo.build_poi import fetch_poi

        counts = fetch_poi(b.geo, b.poi, category)
        _out(counts, "poi: " + ", ".join(f"{k} {v}" for k, v in counts.items()))
        return
    if dataset == "transit":
        from findhome.geo.build_transit import build_transit

        meta = build_transit(b.geo, b.transit_colours)
        _out(meta, f"transit ({meta['source']}): " + ", ".join(f"{k} {v}" for k, v in meta["counts"].items()))
        return
    if dataset == "network":
        from findhome.geo.build_network import build_network

        meta = build_network(b.geo, only=kommun, refresh=refresh)
        _out(meta, "network: " + ", ".join(f"{k} {v['edges']} edges" for k, v in meta["kommuner"].items()))
        return
    if dataset == "buildings":
        from findhome.geo.build_buildings import build_buildings

        meta = build_buildings(b.geo, b.zone, only=kommun)
        _out(meta, "buildings: " + ", ".join(f"{k} {v}" for k, v in meta["kommuner"].items()))
        return
    if dataset == "timetable":
        from findhome.geo.build_timetable import build_timetable

        meta = build_timetable(b.geo)
        _out(meta, f"timetable ({meta['source']}): {meta['stops']} stops, {meta['lines']} lines"
                   + (f", departures for {', '.join(f'{k} {v}' for k, v in meta['ref_dates'].items())}"
                      if meta["departures"] else ", no departures (no GTFS)"))
        return
    if dataset != "zones":
        typer.secho(f"unknown dataset '{dataset}' (available: zones, poi, transit, network, timetable, buildings)", fg="red", err=True)
        raise typer.Exit(2)
    from findhome.config.writer import apply_ops
    from findhome.geo.build_zones import build_zones

    rep = build_zones(b.geo)
    seeded = 0
    if not b.area_aliases.aliases and rep["aliases"]:
        apply_ops("area_aliases", [{"op": "replace", "path": "/aliases", "value": rep["aliases"]}])
        seeded = len(rep["aliases"])
    _out({**rep, "aliases_seeded": seeded},
         f"zones: {rep['zones']} ({rep['districts']} Stockholm districts) → {rep['file']}"
         + (f"\naliases seeded: {seeded} names → config/area_aliases.yaml" if seeded else ""))


# ── area ────────────────────────────────────────────────────
@area_app.command("show")
def area_show():
    """The search area for agents: zones with weight, aliases, bounding box and centre."""
    a = _api().get("/api/area/summary")
    if not a["defined"]:
        _out(a, "no search area defined (Map → Area); profile areas_include/areas_exclude apply")
        return
    lines = [f"search area · buffer {a['buffer_m']} m · {a['area_km2']} km² · bbox {a['bbox']} · centre {a['centre']}"]
    for p in a["pieces"]:
        names = ", ".join(z["name"] for z in p["zones"][:40]) or p["kind"]
        lines.append(f"- {p['label']} ×{p['weight']}: {names}")
    if a["kommuner"]:
        lines.append(f"kommuner: {', '.join(a['kommuner'])}")
    if a["aliases"]:
        lines.append(f"also known as: {', '.join(a['aliases'][:30])}")
    _out(a, "\n".join(lines))


@area_app.command("check")
def area_check(lat: float, lon: float):
    """Area score of one coordinate (inside / distance to the border / per-piece contributions)."""
    r = _api().post("/api/area/eval", {"points": [{"lat": lat, "lon": lon}]})["items"][0]
    where = "inside" if r["inside"] else f"{r['distance_m']} m outside"
    _out(r, f"{where} · score {r['score']} · best {r['best_piece'] or '-'} · zone {(r['zone'] or {}).get('name', '-')}")


# ── connectivity ─────────────────────────────────────────────────
def _job_line(j: dict) -> str:
    state = j.get("state") or ("running" if j["running"] else "idle")
    if j.get("stopped"):
        state += f" ({j['stopped']})"
    eta = f" · eta {j['eta_s'] // 60} min" if j.get("eta_s") else ""
    line = (f"{state} · {j['done']}/{j['total']} · calls {j['calls']} · cached {j['cached']} · estimated {j['estimated']}"
            f" · failed {j.get('failed', 0)} · skipped {j['skipped']} · provider {j['provider'] or '-'}{eta}")
    if j.get("pause_reason"):
        line += f"\npaused: {j['pause_reason']}\nanswer with: findhome connectivity decide continue|estimate|stop"
    if j["last_error"]:
        line += f"\nlast error: {j['last_error']}"
    return line


@connectivity_app.command("refresh")
def connectivity_refresh(scope: Optional[list[str]] = typer.Option(
        None, "--scope", "-s", help="missing | estimates | failed | stale | all (repeatable; default missing + estimates)")):
    """Start the background refresh in the API (resumes; recomputes only the routes in scope)."""
    _out(j := _api().post("/api/connectivity/refresh", {"scope": scope} if scope else {}), _job_line(j))


@connectivity_app.command("plan")
def connectivity_plan(scope: Optional[list[str]] = typer.Option(None, "--scope", "-s", help="as for refresh")):
    """What a refresh would cost before running it: provider calls, cache hits, skipped."""
    p = _api().get("/api/connectivity/plan" + (f"?scope={','.join(scope)}" if scope else ""))
    eta = f" · ~{p['eta_s'] // 60} min" if p.get("eta_s") else ""
    _out(p, f"{p['provider']}: {p['calls']} calls{eta} · {p['cached']} from cache · {p['failed_skipped']} known failures"
            f" · {p['skipped']} kept" + (f" · {p['calls_over_budget']} over the budget" if p["calls_over_budget"] else ""))


@connectivity_app.command("status")
def connectivity_status():
    """Progress of the running or last refresh."""
    _out(j := _api().get("/api/connectivity/status"), _job_line(j))


@connectivity_app.command("decide")
def connectivity_decide(action: str = typer.Argument(..., help="continue | estimate | stop"),
                        remember: bool = typer.Option(False, "--remember", help="Save as on_provider_failure")):
    """Answer a refresh paused by repeated provider errors."""
    _out(j := _api().post("/api/connectivity/decision", {"action": action, "remember": remember}), _job_line(j))


@connectivity_app.command("routes")
def connectivity_routes(status: Optional[str] = typer.Option(None, "--status", help="cached,stale,estimated,failed,missing"),
                        zone: Optional[str] = typer.Option(None, "--zone"), limit: int = typer.Option(50, "--limit")):
    """Planned routes with their status, e.g. --status failed."""
    qs = "&".join(f"{k}={v}" for k, v in (("status", status), ("zone", zone), ("limit", limit)) if v)
    r = _api().get(f"/api/connectivity/routes?{qs}")
    lines = [f"{r['total']} routes"] + [
        f"{i['status']:9} {i['zone'][:28]:28} → {i['point'][:24]:24} {i['direction']:10} {i['window_label']:8} "
        f"{'' if i['minutes'] is None else round(i['minutes'])}{(' · ' + i['error']) if i['error'] else ''}"
        for i in r["items"]]
    _out(r, "\n".join(lines))


# ── zone ─────────────────────────────────────────────────────
@zone_app.command("heatmap")
def zone_heatmap(zone_id: str, sets: str = typer.Option("rail,bus", "--sets", help="zone.yaml target sets, comma list"),
                 mode: str = typer.Option("walk", "--mode", help="walk | bike"),
                 neighbours: bool = typer.Option(False, "--neighbours", help="include the touching zones")):
    """Minutes from the zone's homes to the nearest target of each set (median, p90, share within 5 / 10 min)."""
    h = _api().get(f"/api/zone/{zone_id}/heatmap?sets={sets}&mode={mode}&neighbours={str(neighbours).lower()}")
    lines = [f"{zone_id} · {mode} · {len(h['segments']['features'])} segments · {h['homes']} homes ({h['homes_source']})"
             + (" · cached" if h.get("cached") else "")]
    for s, v in h["summary"].items():
        med = "–" if v["median_s"] is None else f"{v['median_s'] / 60:.1f} min"
        p90 = "–" if v["p90_s"] is None else f"{v['p90_s'] / 60:.1f} min"
        lines.append(f"  {s:10} median {med:9} p90 {p90:9} ≤5 min {v['share_le_5min']:.0%} · ≤10 min "
                     f"{v['share_le_10min']:.0%} · {v['targets']} targets")
    _out({k: v for k, v in h.items() if k != "segments"}, "\n".join(lines))


@zone_app.command("indices")
def zone_indices_cmd(zone_id: Optional[str] = typer.Argument(None, help="one zone; omit with --all"),
                     all_zones: bool = typer.Option(False, "--all", help="compute every zone (a few seconds each)")):
    """Zone indices (transport, services, combined): one zone, or fill the cache for every zone (no API calls)."""
    api = _api()
    if not all_zones:
        if not zone_id:
            typer.secho("give a zone id or --all", fg="red", err=True)
            raise typer.Exit(2)
        r = api.get(f"/api/zone/{zone_id}/indices")
        m = r["measured"]
        lines = [f"{zone_id}: transport {r['transport']} · services {r['services']} · combined {r['combined']}"]
        lines += [f"  {w:10} transport {v['transport']} · lines {m['lines'].get(w)} · {m['frequency'].get(w)}/h"
                  for w, v in r["windows"].items()]
        lines.append(f"  walk: rail {m['rail_access_min']} min · bus {m['bus_access_min']} min · coverage {m['coverage']}"
                     f" · {m['reachable_stops']} stops within reach")
        lines += [f"  {sid:10} walk {d['walk_min']} min · {d['choice']} within reach · score {d['score'] and round(d['score'], 2)}"
                  f" · weight {d['weight']}" for sid, d in (r.get("services_detail") or {}).items()]
        _out(r, "\n".join(lines))
        return
    zones = api.get("/api/geo/zones")                  # served as application/geo+json: the client returns text
    ids = [f["properties"]["zone_id"] for f in (json.loads(zones) if isinstance(zones, str) else zones)["features"]]
    for done, zid in enumerate(ids, 1):
        r = api.get(f"/api/zone/{zid}/indices")
        if not r.get("cached"):
            typer.echo(f"{done}/{len(ids)} {zid}: transport {r['transport']} · services {r['services']} · combined {r['combined']}")
    _out({"zones": len(ids)}, f"indices ready for {len(ids)} zones")


@zone_app.command("centroids")
def zone_centroids_cmd():
    """Build every zone's connectivity centroids (stations within a short walk of its homes; runs locally)."""
    from findhome.config.loader import load_all
    from findhome.geo.store import load_zones
    from findhome.zone.centroid_build import build_centroids

    zones = load_zones()
    if zones is None:
        typer.secho("zones not built yet: findhome geo fetch zones", fg="red", err=True)
        raise typer.Exit(2)
    meta = build_centroids(load_all(), zones, progress=lambda n, t, z: typer.echo(f"{n}/{t} {z}", err=True) if n % 25 == 0 else None)
    _out(meta, f"centroids: {meta['centroids']} in {meta['zones']} zones ({meta['groups']}), {meta['stations']} unique stations,"
               f" max {meta['max_per_zone']} per zone")


if __name__ == "__main__":
    app()
