"""Site login by email and password, for a step that reads pages only a logged-in user sees (Bostadsförmedlingen's queue).

A site may describe its email-and-password login in `site.yaml` `auth.login`; your email and password live in the
gitignored `config/site_logins.env` under the names `auth.login` gives. When the batch read finds Chrome logged out,
the agent asks for a login script (`findhome jobs site-login <job_run>`). The script carries only a one-time code: on
the site's login page it fetches the email and password from this app (`GET /api/site-login/<code>`, answered once,
within a few minutes, only to the login page's origin), fills the form and submits it. The password never reaches the
agent, a script file or a log.

One login attempt per job run; the script never submits the form twice in a tab (a refused login stops the step, so
the account is never locked by retries).
"""
from __future__ import annotations

import json
import secrets as pysecrets
import time
from pathlib import Path
from typing import Any

from dotenv import dotenv_values

FILE = "site_logins.env"
TTL_S = 300                                   # a login script's code is good for 5 minutes
_codes: dict[str, dict[str, Any]] = {}         # one-time code → {site, origin, expires}; this API process only
_tried: set[str] = set()                       # job runs that already got their one login script


def _dir() -> Path:
    """The config folder the app loaded (the store's; by default the repo's config/)."""
    from findhome.config.store import get_store

    return get_store().cdir


def login_cfg(site_cfg) -> dict[str, Any] | None:
    """The site's email-and-password login (site.yaml auth.login), or None."""
    return ((site_cfg.auth or {}).get("login") or None) if site_cfg is not None else None


def credentials(site_cfg) -> tuple[str, str] | None:
    """(email, password) from config/site_logins.env, read now (so an edit counts without a restart). Never loaded into
    the process environment: the agents the app starts inherit that environment."""
    cfg = login_cfg(site_cfg)
    path = _dir() / FILE
    if not cfg or not path.exists():
        return None
    values = dotenv_values(path)
    user = (values.get(cfg["user_env"]) or "").strip()
    password = values.get(cfg["password_env"]) or ""
    return (user, password) if user and password else None


def hint(site_cfg) -> str | None:
    """What a logged-out read tells you: how to log in automatically, or nothing when the site has no such login."""
    cfg = login_cfg(site_cfg)
    if not cfg:
        return None
    if credentials(site_cfg):
        return f"the automatic login ({cfg['user_env']}) did not log Chrome in: check config/{FILE}"
    return (f"log in to {site_cfg.name} in Chrome, or put your email login in config/{FILE} "
            f"({cfg['user_env']}, {cfg['password_env']}) to log in automatically")


def status(site_cfg) -> str:
    """`available` (the site has a login and your credentials are set), `not_configured` or `none`."""
    if not login_cfg(site_cfg):
        return "none"
    return "available" if credentials(site_cfg) else "not_configured"


class LoginError(Exception):
    pass


def issue(site_cfg, job_run: str) -> dict[str, Any]:
    """A one-time code for the job run's login script. One per job run."""
    cfg = login_cfg(site_cfg)
    if not cfg:
        raise LoginError(f"{site_cfg.slug} has no email login (site.yaml auth.login)")
    if not credentials(site_cfg):
        raise LoginError(hint(site_cfg))
    if job_run in _tried:
        raise LoginError("this job run already tried to log in once: not again (a refused login is not retried)")
    _tried.add(job_run)
    now = time.time()
    for code in [c for c, v in _codes.items() if v["expires"] < now]:
        del _codes[code]
    code = pysecrets.token_urlsafe(24)
    _codes[code] = {"site": site_cfg.slug, "origin": cfg["origin"], "expires": now + TTL_S}
    return {"code": code, "cfg": cfg}


def take(code: str, origin: str | None, sites) -> tuple[str, str] | None:
    """The email and password for a code, once, to the site's login origin only; None otherwise."""
    entry = _codes.get(code)
    if not entry or entry["expires"] < time.time() or origin != entry["origin"]:
        return None
    del _codes[code]
    return credentials(sites.get(entry["site"]))


def login_origins(sites) -> set[str]:
    """The origins of the sites' login pages (CORS for GET /api/site-login/<code>)."""
    return {cfg["origin"] for s in sites.values() if (cfg := login_cfg(s))}


SCRIPT = r"""// Login script for %(site)s, built by the app for job run %(job_run)s. One use; it holds no password.
// Run it on the tab: it answers one short JSON line. It never submits the form twice in this tab.
(async () => {
  const P = %(p)s;
  const say = (o) => JSON.stringify(o);
  if (location.origin !== P.origin) return say({ step: 'not_on_login_page', url: location.origin + location.pathname });
  const user = document.querySelector(`input[name="${P.user_field}"]`);
  const pass = document.querySelector(`input[name="${P.password_field}"]`);
  const KEY = '__fhLoginSubmitted';
  if (sessionStorage.getItem(KEY)) {                  // back on the form after a submit: the site refused the login
    const shown = [...document.querySelectorAll('.alert, .error, .has-error, [role=alert], .help-block.show, p, h2')]
      .map((e) => (e.textContent || '').replace(/\s+/g, ' ').trim()).filter((t) => t && t.length < 200).slice(0, 3);
    return say({ step: 'refused', message: shown.join(' | ') || document.title });
  }
  if (!user || !pass) {
    const link = document.querySelector(P.method_link);
    if (link) { location.href = link.href; return say({ step: 'opening_form' }); }
    return say({ step: 'error', error: 'no email login on this page' });
  }
  const stop = new AbortController(), timer = setTimeout(() => stop.abort(), 10000);
  let cred = null;
  try {
    const res = await fetch(`${P.api}/api/site-login/${P.code}`, { signal: stop.signal });
    if (!res.ok) return say({ step: 'error', error: `the app gave no login (${res.status}): ask for a new login script` });
    cred = await res.json();
  } catch (e) {
    return say({ step: 'blocked', error: `no answer from the app in 10 s: allow ${P.origin} Apps on device in Chrome (site settings)` });
  } finally { clearTimeout(timer); }
  const set = (el, v) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
  };
  set(user, cred.user); set(pass, cred.password); cred = null;
  sessionStorage.setItem(KEY, '1');
  const button = user.form && user.form.querySelector('[type=submit]');
  setTimeout(() => (button ? button.click() : user.form.requestSubmit()), 50);
  return say({ step: 'submitted' });
})()
"""


def script(site_cfg, job_run: str, api: str) -> dict[str, Any]:
    """The login script of a job run (one per job run) and the page to open first."""
    got = issue(site_cfg, job_run)
    cfg = got["cfg"]
    p = {"api": api, "code": got["code"], "origin": cfg["origin"], "method_link": cfg.get("method_link") or "",
         "user_field": cfg.get("user_field") or "user", "password_field": cfg.get("password_field") or "password"}
    js = SCRIPT % {"site": site_cfg.slug, "job_run": job_run, "p": json.dumps(p)}
    return {"script": js, "open": cfg["start"], "origin": cfg["origin"], "site": site_cfg.slug}
