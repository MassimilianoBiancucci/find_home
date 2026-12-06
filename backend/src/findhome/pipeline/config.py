"""A site's effective pipeline: config/agent.yaml `pipeline.defaults`, overridden step by step by the site's own
`pipeline:` in sites/<slug>/site.yaml. The order is fixed; a step can only be turned off or have its settings
changed. Methods default to what the site allows: `script` where the site may be read by script, else the browser
agent. A step a site does not need is not part of its pipeline (`not_applicable()`): it is never run, and the site's
`pipeline:` may not set it."""
from __future__ import annotations

from typing import Any

STEPS = ("scan", "details", "pets", "status", "analysis", "routes", "score")
BUILTIN: dict[str, dict[str, Any]] = {          # when agent.yaml sets nothing
    "scan": {"on": True, "model": "sonnet"},
    "details": {"on": True, "model": "sonnet", "n": 40, "refresh_days": 15},
    "pets": {"on": True, "model": "haiku", "n": 50},
    "status": {"on": True, "model": "sonnet", "n": 30},
    "analysis": {"on": True},
    "routes": {"on": True, "min_score": 0.70},
    "score": {"on": True},
}
# what each step costs, for the pipeline page and the info page
COSTS = {"scan": "browser: tokens · script: requests only",
         "details": "agent: tokens per page · batch: a few turns per run · script: requests only",
         "pets": "tokens (small model), keyword rules free", "status": "agent: tokens per page · batch: a few turns per run · script: requests only",
         "analysis": "free (local data)", "routes": "ResRobot calls (cached per ~100 m)", "score": "free"}


def defaults(agent) -> dict[str, dict[str, Any]]:
    given = ((getattr(agent, "pipeline", None) or {}).get("defaults") or {})
    return {k: {**BUILTIN[k], **(given.get(k) or {})} for k in STEPS}


def not_applicable(site) -> dict[str, str]:
    """The steps a site's pipeline does without, each with the reason. The status step, on a site whose scan reads a
    complete feed (`ad_status.feed_complete_min`): every scan marks the ads it lists open and closes those missing
    from the feed, so no ad is ever due for a check; unless the site's pages tell more when read logged in, in your
    Chrome (`scan.browser.batch_reads.status`: Bostadsförmedlingen's queue place)."""
    out = {}
    batch = ((site.scan or {}).get("browser") or {}).get("batch_reads") or {}
    if (site.ad_status or {}).get("feed_complete_min") and "status" not in batch:
        out["status"] = ("the scan reads the site's complete feed: it marks every listed ad open and closes the ads "
                         "missing from it (ad_status.feed_complete_min), so no ad is ever due for a check")
    return out


def site_pipeline(bundle, slug: str) -> dict[str, dict[str, Any]]:
    """Every step of the site's pipeline with its effective settings (defaults ← site), methods filled in. A step the
    site does without is `{"on": false, "na": "<why>"}`."""
    site = bundle.sites[slug]
    own = site.pipeline or {}
    out = {k: {**v, **(own.get(k) or {})} for k, v in defaults(bundle.agent).items()}
    for k, why in not_applicable(site).items():
        out[k] = {"on": False, "na": why}
    scripted = site.script_scan()[0]
    out["scan"].setdefault("method", "script" if scripted else "browser")
    out["details"].setdefault("method", "script" if scripted else "agent")
    if "na" not in out["status"]:
        out["status"].setdefault("method", "script" if scripted else "agent")
    if out["scan"]["method"] == "browser" and not out["scan"].get("pages"):
        out["scan"]["pages"] = site.browser_pages()[0]
    return out


def pipeline_errors(agent, sites: dict[str, Any]) -> list[str]:
    """A method the site does not allow, or a pipeline on a site that is never scanned."""
    errors = []
    for slug, site in sites.items():
        own = site.pipeline or {}
        if not own:
            continue
        where = f"sites/{slug}/site.yaml: pipeline"
        if site.role == "origin":
            errors.append(f"{where}: an origin-only site is never scanned: remove its pipeline")
            continue
        for step, why in not_applicable(site).items():
            if step in own:
                errors.append(f"{where}/{step}: not part of this site's pipeline ({why}): remove it")
        script_ok, why_script = site.script_scan()
        browser_ok, why_browser = site.browser_scan()
        scan = (own.get("scan") or {}).get("method")
        if scan == "script" and not script_ok:
            errors.append(f"{where}/scan/method: script not allowed ({why_script})")
        if scan == "browser" and not browser_ok:
            errors.append(f"{where}/scan/method: browser not allowed ({why_browser})")
        batch = ((site.scan or {}).get("browser") or {}).get("batch_reads") or {}
        for step in ("details", "status"):
            method = (own.get(step) or {}).get("method")
            if method == "script" and not script_ok:
                errors.append(f"{where}/{step}/method: script not allowed ({why_script})")
            if method == "batch" and step not in batch:
                errors.append(f"{where}/{step}/method: batch not allowed (no scan.browser.batch_reads.{step})")
    return errors


def min_score(bundle, slug: str | None = None) -> float:
    """The routes threshold of a site's pipeline (the defaults' without a site)."""
    if slug and slug in bundle.sites:
        return float(site_pipeline(bundle, slug)["routes"]["min_score"])
    return float(defaults(bundle.agent)["routes"]["min_score"])
