"""Batch page reads (gate G3): one script reads a job run's listing pages from inside your Chrome.

The agent opens any page of the site and runs the script the app builds for its job run. The script fetches each
queued listing's page (same origin, your cookies, 3 s apart, one retry on a network error), parses it with
DOMParser, runs the site's own `detail_extract.js` or `status_check.js` on the parsed page and posts the result to
`POST /api/inbox/raw` exactly as those scripts do on an open page. A page whose read misses a field the site requires
(site.yaml `scan.browser.batch_reads.<kind>.require`, e.g. Qasa's description, kept in the page as a flight
reference) is not posted: its item stays queued for the usual one-page read. The script runs in the background (the
browser tool gives up on a call after 45 s) and leaves a short summary in `window.__fhBatch`. A status read that finds
Chrome logged out stops and says whether the site's email login is set up (`login`, `hint`: jobs/login.py).
"""
from __future__ import annotations

import json
from typing import Any

from findhome.core.paths import sites_dir
from findhome.jobs import login
from findhome.jobs.service import JobError, _all, _one

KINDS = {"listing_details": "detail", "listing_status": "status"}
SCRIPTS = {"detail": "detail_extract.js", "status": "status_check.js"}

TEMPLATE = r"""// Batch read of job run %(job_run)s (%(kind)s, %(site)s), built by the app. Run it on any open page of the site.
// It starts in the background and answers "started"; `await window.__fhBatchWait()` gives the summary.
window.__fhBatch = null; window.__fhBatchN = 0;
// `await window.__fhBatchWait()`: the summary once ready, else "running <pages done>", within 40 s
window.__fhBatchWait = async () => {
  for (let i = 0; i < 40 && !window.__fhBatch; i++) await new Promise((r) => setTimeout(r, 1000));
  return window.__fhBatch ? JSON.stringify(window.__fhBatch) : `running ${window.__fhBatchN}/%(n)d`;
};
(async () => {
  const P = %(post)s;
  const PAGES = %(pages)s;
  const REQUIRE = %(require)s;
  const READ = (document, location, performance, window, self) => (%(reader)s);
  const out = { kind: P.kind, total: PAGES.length, posted: 0, left: 0, failed: 0, challenge: false };
  for (const [i, p] of PAGES.entries()) {
    if (i) await new Promise((r) => setTimeout(r, 3000));
    let resp = null, html = null;
    for (let attempt = 0; attempt < 2 && html === null; attempt++) {
      try { resp = await fetch(p.url, { credentials: 'include', redirect: 'follow' }); html = await resp.text(); }
      catch (e) { if (!attempt) await new Promise((r) => setTimeout(r, 5000)); }
    }
    window.__fhBatchN = i + 1;
    if (html === null) { out.failed++; out.left++; continue; }
    const page = new DOMParser().parseFromString(html, 'text/html');
    if (resp.status === 429 || resp.status === 403
        || /security checkpoint|just a moment|captcha|access denied|are you a robot/i.test(page.title || '')) {
      out.challenge = true; out.left += PAGES.length - i; break;          // never get around a checkpoint
    }
    let doc;
    try {
      doc = await READ(page, new URL(resp.url), { getEntriesByType: () => [{ responseStatus: resp.status }] }, {}, {});
    } catch (e) { out.failed++; out.left++; continue; }
    if (P.kind === 'status' && doc && doc.queue && doc.queue.logged_in === false) {
      out.logged_out = true; out.left += PAGES.length - i;              // the queue needs your login: read nothing more
      out.login = P.login; if (P.hint) out.hint = P.hint;               // available: the agent may log in (site.yaml auth.login)
      break;
    }
    const incomplete = P.kind === 'detail' ? (!doc || !doc.listing ? false : REQUIRE.some((k) => doc[k] == null || doc[k] === ''))
      : (!doc || doc.status === 'unknown');
    if (incomplete) { out.left++; continue; }                            // stays queued: the agent reads that page
    // Chrome holds every request of a site not allowed "Apps on device": the very first post never answers. Once a post
    // went through, a slow answer is the app at work (a floor plan PDF to render, other updates running): wait longer
    // and leave only that page to the agent.
    const first = out.posted === 0;
    const stop = new AbortController(), timer = setTimeout(() => stop.abort(), first ? 10000 : 60000);
    try {
      const res = await fetch(`${P.api}/api/inbox/raw`, { method: 'POST', headers: { 'content-type': 'application/json' },
        signal: stop.signal, body: JSON.stringify({ kind: P.kind, site: P.site, run: P.run, job_run: P.job_run, url: p.url, doc }) });
      if (res.ok) out.posted++; else { out.failed++; out.left++; }
    } catch (e) {
      if (e && e.name === 'AbortError' && first) {
        out.blocked = 'no answer from the app in 10 s: allow this site Apps on device in Chrome (site settings)';
        out.left += PAGES.length - i; break;
      }
      out.failed++; out.left++;                                            // this page only: the agent reads it
    } finally { clearTimeout(timer); }
  }
  window.__fhBatch = out;
})().catch((e) => { window.__fhBatch = { error: String(e) }; });
'started'
"""


def _reader(site: str, kind: str) -> str:
    text = (sites_dir() / site / SCRIPTS[kind]).read_text(encoding="utf-8").strip()
    return text[:-1] if text.endswith(";") else text


def batch_reads(site_cfg) -> dict[str, dict[str, Any]]:
    """What the site may read in batch (site.yaml scan.browser.batch_reads): {details: {require: [...]}, status: {}}."""
    return ((site_cfg.scan or {}).get("browser") or {}).get("batch_reads") or {}


async def batch_script(conn, bundle, job_run: str, agent_run: str, api: str) -> dict[str, Any]:
    """The script for a job run's queued items, with the page of the site to open first."""
    run = await _one(conn, "SELECT id, job_key, settings, status FROM job_runs WHERE id::text = %s", (job_run,))
    if not run:
        raise JobError("no such job run")
    kind = KINDS.get(run["job_key"])
    if not kind:
        raise JobError(f"job '{run['job_key']}' has no batch read")
    sites = (run["settings"].get("subset") or {}).get("sites") or []
    if len(sites) != 1:
        raise JobError("a batch read works on one site: give the job run's subset one site")
    site = sites[0]
    cfg = bundle.sites.get(site)
    step = "details" if kind == "detail" else "status"
    if cfg is None or step not in batch_reads(cfg):
        raise JobError(f"{site} does not allow batch reads for {step} (site.yaml scan.browser.batch_reads)")
    items = await _all(conn, """SELECT l.short_id, ls.url FROM job_items i JOIN listings l ON l.id = i.listing_id
                                JOIN LATERAL (SELECT url FROM listing_sources s WHERE s.listing_id = l.id
                                              AND s.site_slug = %s AND s.url IS NOT NULL
                                              ORDER BY (s.ad_status IN ('open', 'unknown')) DESC, s.last_seen_at DESC
                                              LIMIT 1) ls ON true
                                WHERE i.job_run_id = %s AND i.state = 'queued' ORDER BY i.position""",
                       (site, run["id"]))
    js = TEMPLATE % {
        "job_run": job_run, "kind": kind, "site": site, "n": len(items),
        "post": json.dumps({"api": api, "site": site, "run": agent_run, "job_run": job_run, "kind": kind,
                            "login": login.status(cfg), "hint": login.hint(cfg)}, ensure_ascii=False),
        "pages": json.dumps([{"short_id": r["short_id"], "url": r["url"]} for r in items], ensure_ascii=False),
        "require": json.dumps((batch_reads(cfg)[step] or {}).get("require") or []),
        "reader": _reader(site, kind),
    }
    return {"script": js, "pages": len(items), "open": cfg.url, "site": site, "kind": kind}
