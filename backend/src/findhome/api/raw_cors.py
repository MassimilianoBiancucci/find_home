"""CORS for the two requests a browser script may send to this app: a listing site's page posting its extracted data
(POST /api/inbox/raw), allowed to the origins of the sites read in your browser (a browser scan, or batch reads in
`scan.browser.batch_reads`: Bostadsförmedlingen's queue); and a site's login page fetching your email login for one
login script (GET /api/site-login/<code>), allowed only to the login origins in `site.yaml` `auth.login`. Chrome's
private-network preflight is answered; every other path keeps the app's normal CORS."""
from __future__ import annotations

from urllib.parse import urlparse

from starlette.types import ASGIApp, Receive, Scope, Send

PATH = "/api/inbox/raw"
LOGIN = "/api/site-login/"


def login_origins() -> set[str]:
    from findhome.config.store import get_store
    from findhome.jobs.login import login_origins as origins

    bundle = get_store().bundle
    return origins(bundle.sites) if bundle else set()


def site_origins() -> set[str]:
    from findhome.config.store import get_store

    bundle = get_store().bundle
    out: set[str] = set()
    for site in (bundle.sites.values() if bundle else []):
        read_in_browser = site.browser_scan()[0] or ((site.scan or {}).get("browser") or {}).get("batch_reads")
        if read_in_browser and site.url:
            u = urlparse(site.url)
            host = u.netloc
            for h in {host, host.removeprefix("www."), "www." + host.removeprefix("www.")}:
                out.add(f"{u.scheme}://{h}")
    return out


class RawInboxCors:
    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        login = scope["type"] == "http" and scope["path"].startswith(LOGIN)
        if scope["type"] != "http" or (scope["path"] != PATH and not login):
            await self.app(scope, receive, send)
            return
        headers = {k.decode().lower(): v.decode() for k, v in scope["headers"]}
        origin = headers.get("origin")
        allowed = origin in (login_origins() if login else site_origins()) if origin else False
        cors = [(b"access-control-allow-origin", origin.encode()), (b"vary", b"Origin")] if allowed else []
        if scope["method"] == "OPTIONS":
            extra = [(b"access-control-allow-methods", b"GET" if login else b"POST"),
                     (b"access-control-allow-headers", b"content-type"),
                     (b"access-control-allow-private-network", b"true"), (b"access-control-max-age", b"600")]
            await send({"type": "http.response.start", "status": 204 if allowed else 403,
                        "headers": cors + (extra if allowed else [])})
            await send({"type": "http.response.body", "body": b""})
            return

        async def send_with_cors(message):
            if message["type"] == "http.response.start" and allowed:
                message = {**message, "headers": list(message.get("headers", [])) + cors}
            await send(message)
        await self.app(scope, receive, send_with_cors)
