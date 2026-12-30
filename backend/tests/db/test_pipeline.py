"""The update pipeline of a site, its steps stubbed: the fixed order, a step turned off, a failure that stops the rest
and keeps what finished, one pipeline at a time per site, cancel, and the pipeline id on the runs a step starts."""
from __future__ import annotations

import asyncio
import time

import psycopg
import pytest
from psycopg.rows import dict_row

from findhome.pipeline.config import STEPS


def _sql(db_url, sql, params=()):
    with psycopg.connect(db_url, row_factory=dict_row, autocommit=True) as c:
        cur = c.execute(sql, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture
def stub(monkeypatch):
    """Every step replaced by a recorder; `behave[step]` changes one step's behaviour."""
    from findhome.pipeline import steps

    ran: list[str] = []
    behave: dict = {}

    def make(name):
        async def fn(ctx, cfg):
            ran.append(name)
            if name in behave:
                return await behave[name](ctx, cfg)
            return {"counts": {"n": 1}}
        return fn
    monkeypatch.setattr(steps, "STEP_FNS", {k: make(k) for k in STEPS})
    return ran, behave


def _wait(client, pid, timeout=10):
    t0 = time.monotonic()
    while time.monotonic() - t0 < timeout:
        p = client.get(f"/api/pipelines/{pid}").json()
        if p["status"] != "running":
            return p
        time.sleep(0.05)
    raise AssertionError("pipeline did not end")


def _turn_off(step: str, site: str = "qasa"):
    from findhome.config.store import get_store

    store = get_store()
    path = store.sdir / site / "site.yaml"
    text = path.read_text()
    line = next(x for x in text.splitlines() if x.strip().startswith(f"{step}:") and "on: true" in x)
    path.write_text(text.replace(line, line.replace("on: true", "on: false")))
    assert store.reload()


def test_steps_run_in_order_and_an_off_step_is_skipped(client, stub):
    ran, _ = stub
    _turn_off("pets")
    pid = client.post("/api/sites/qasa/update").json()["pipeline"]["id"]
    p = _wait(client, pid)
    assert p["status"] == "ok" and ran == [s for s in STEPS if s != "pets"]
    assert p["steps"]["pets"]["state"] == "off" and p["steps"]["scan"]["state"] == "done"
    assert p["steps"]["score"]["counts"] == {"n": 1} and p["order"] == list(STEPS)
    assert p["settings"]["scan"]["method"] == "browser" and p["settings"]["routes"]["min_score"] == 0.7
    assert client.get("/api/pipelines?site=qasa").json()["items"][0]["id"] == pid


def test_a_failure_stops_the_site_and_keeps_what_finished(client, stub):
    from findhome.pipeline.supervisor import StepFailed

    ran, behave = stub

    async def boom(ctx, cfg):
        raise StepFailed("the agent run ended: error")
    behave["details"] = boom
    p = _wait(client, client.post("/api/sites/samtrygg/update").json()["pipeline"]["id"])
    assert p["status"] == "failed" and p["reason"].startswith("details: the agent run ended")
    assert ran == ["scan", "details"] and p["steps"]["scan"]["state"] == "done"
    assert p["steps"]["details"]["state"] == "failed"
    assert all(p["steps"][s]["state"] == "not_run" for s in ("pets", "status", "analysis", "routes", "score"))


def test_one_update_per_site_and_cancel(client, stub):
    from findhome.pipeline import supervisor

    _ran, behave = stub

    async def slow(ctx, cfg):
        while ctx.pid not in supervisor._cancelled:
            await asyncio.sleep(0.02)
        raise supervisor.Cancelled()
    behave["scan"] = slow
    pid = client.post("/api/sites/qasa/update").json()["pipeline"]["id"]
    again = client.post("/api/sites/qasa/update")
    assert again.status_code == 409 and "already updating" in again.json()["detail"]
    assert client.post("/api/sites/samtrygg/update").status_code == 200          # another site: side by side
    assert client.post(f"/api/pipelines/{pid}/cancel").json()["status"] == "cancelling"
    p = _wait(client, pid)
    assert p["status"] == "cancelled" and p["steps"]["scan"]["state"] == "cancelled"
    assert p["steps"]["details"]["state"] == "not_run"


def test_the_runs_a_step_starts_carry_the_pipeline_id(client, stub, db_url):
    from findhome.pipeline.supervisor import link

    _ran, behave = stub
    jr = _sql(db_url, "INSERT INTO job_runs (job_key, settings, counts) VALUES ('pet_text', '{}', '{}') RETURNING id")[0]["id"]

    async def linking(ctx, cfg):
        await link("job_runs", jr, ctx.pid)
        return {"job_run": str(jr)}
    behave["pets"] = linking
    p = _wait(client, client.post("/api/sites/qasa/update").json()["pipeline"]["id"])
    assert [str(r["id"]) for r in p["job_runs"]] == [str(jr)] and p["steps"]["pets"]["job_run"] == str(jr)


def test_origin_sites_have_no_update(client):
    assert client.post("/api/sites/blocket-bostad/update").status_code == 409


def test_the_real_steps_with_fake_agents(client, db_url, monkeypatch):
    """A Qasa update with its real steps: the agents are faked (they end ok at once), the house analysis stubbed."""
    import uuid

    from psycopg.types.json import Jsonb

    from findhome.agentrun import launcher
    from findhome.api.routers import house
    from findhome.pipeline import steps, supervisor

    cards = [{"source": {"site_slug": "qasa", "external_id": f"q{i}", "url": f"https://listing.invalid/q{i}",
                         "method": "agent_browser"}, "title": f"Fiktiv {i}", "address_raw": f"Påhittad väg {i}, Exempelby",
              "rent_sek": 11000, "rooms_rok": 2, "size_m2": 50, "lat": 59.27 + i / 100, "lon": 18.08,
              **({"description_excerpt": "Ljus tvåa nära parken."} if i == 0 else {})} for i in range(2)]
    client.post("/api/ingest/listings", json={"listings": cards})
    started: list[str] = []

    async def fake_start(_b, profile, params, kind):
        rid = str(uuid.uuid4())
        started.append(profile)
        _sql(db_url, """INSERT INTO agent_runs (id, profile, command, run_dir, started_by, launcher, kind, status,
                        site_slug, cost_usd) VALUES (%s, %s, 'claude', 'runs/fictional', 'app', 'cli', 'job', 'ok',
                        %s, 0.05)""", (rid, profile, params.get("site")))
        return {"id": rid}

    async def fake_payload(conn, b, L):
        await conn.execute("""INSERT INTO listing_location (listing_id, version, payload) VALUES (%s, 'v-fict', %s)
                              ON CONFLICT DO NOTHING""", (L["id"], Jsonb({"zone": {"id": "z"}, "walks": {}})))
        return {"zone": {"id": "z"}, "walks": {}}
    monkeypatch.setattr(launcher, "start", fake_start)
    monkeypatch.setattr(house, "house_payload", fake_payload)
    monkeypatch.setattr("findhome.zone.house.version", lambda b, lat, lon: "v-fict")
    monkeypatch.setattr(supervisor, "POLL_S", 0.05)

    async def scan(ctx, cfg):                    # the browser scan "sees" the two listings again
        res = await steps.scan(ctx, cfg)
        _sql(db_url, "UPDATE listing_sources SET last_seen_at = clock_timestamp() WHERE site_slug = 'qasa'")
        return res
    monkeypatch.setitem(steps.STEP_FNS, "scan", scan)
    p = _wait(client, client.post("/api/sites/qasa/update").json()["pipeline"]["id"], timeout=30)
    assert p["status"] == "ok", p
    assert started[:2] == ["browser_scan", "listing_details_batch"] and "pet_text" in started   # Qasa: batch
    s = p["steps"]
    assert s["scan"]["agent_run"] and s["scan"]["cost_usd"] == 0.05
    assert s["details"]["job_run"] and s["details"]["agent_status"] == "ok"
    assert s["analysis"]["counts"]["listings"] == 2 and s["analysis"]["counts"]["analysed"] == 2
    assert s["routes"]["counts"]["calls"] == 0 and s["score"]["counts"]["scored"] == 2
    assert {r["profile"] for r in p["agent_runs"]} >= {"browser_scan", "listing_details_batch", "pet_text"}
    assert all(j["job_key"] in ("listing_details", "pet_text", "listing_status") for j in p["job_runs"])


def test_the_pipeline_page_reads_and_saves_site_yaml(client):
    from findhome.config.store import get_store

    got = client.get("/api/sites/qasa/pipeline").json()
    assert got["order"] == list(STEPS) and got["methods"]["scan"] == ["browser"] and got["methods"]["details"] == ["agent", "batch"]
    assert got["steps"]["pets"]["model"] == "haiku" and got["own"]["scan"]["method"] == "browser"
    new = {**got["own"], "pets": {"on": False}, "routes": {"on": True, "min_score": 0.8}}
    saved = client.put("/api/sites/qasa/pipeline", json={"pipeline": new}).json()
    assert saved["steps"]["pets"]["on"] is False and saved["steps"]["routes"]["min_score"] == 0.8
    text = (get_store().sdir / "qasa" / "site.yaml").read_text()
    assert "pets: {on: false}" in text and "risk_note:" in text            # the rest of the file is kept
    bad = client.put("/api/sites/qasa/pipeline", json={"pipeline": {**new, "scan": {"on": True, "method": "script"}}})
    assert bad.status_code == 422 and "script not allowed" in bad.json()["detail"]
    assert "pets: {on: false}" in (get_store().sdir / "qasa" / "site.yaml").read_text()   # refused: file unchanged
    bf = client.get("/api/sites/bostadsformedlingen/pipeline").json()
    assert bf["steps"]["status"]["method"] == "batch" and bf["steps"]["status"]["every_update"] is True
    assert "na" not in bf["steps"]["status"]                            # read logged in: the queue place
    reset = client.put("/api/sites/qasa/pipeline", json={"pipeline": None}).json()
    assert reset["own"] == {} and reset["steps"]["pets"]["on"] is True


def test_runs_filter_by_pipeline(client, stub, db_url):
    import uuid

    _ran, behave = stub
    rid = str(uuid.uuid4())

    async def agent(ctx, cfg):
        from findhome.pipeline.supervisor import link

        _sql(db_url, """INSERT INTO agent_runs (id, profile, command, run_dir, started_by, launcher, kind, status)
                        VALUES (%s, 'browser_scan', 'claude', 'runs/x', 'app', 'cli', 'scan', 'ok')""", (rid,))
        await link("agent_runs", rid, ctx.pid)
        return {}
    behave["scan"] = agent
    pid = _wait(client, client.post("/api/sites/qasa/update").json()["pipeline"]["id"])["id"]
    _sql(db_url, """INSERT INTO agent_runs (profile, command, run_dir, started_by, launcher, kind, status)
                    VALUES ('browser_scan', 'claude', 'runs/y', 'app', 'cli', 'scan', 'ok')""")
    t = client.get(f"/api/runs?pipeline={pid}").json()
    assert [a["id"] for a in t["agent_runs"]] == [rid] and [p["id"] for p in t["pipelines"]] == [pid]
    assert len(client.get("/api/runs").json()["agent_runs"]) == 2
    sites = {s["slug"]: s for s in client.get("/api/sites").json()["items"]}
    assert sites["qasa"]["last_pipeline"]["id"] == pid and sites["qasa"]["update"] is True
    assert sites["blocket-bostad"]["update"] is False


def test_update_all_starts_every_site_together_and_reports_the_running_ones(client, stub):
    from findhome.pipeline import supervisor

    _ran, behave = stub
    gate: dict = {"open": False}

    async def slow(ctx, cfg):
        while not gate["open"] and ctx.pid not in supervisor._cancelled:
            await asyncio.sleep(0.02)
        return {"counts": {"new": 2}}
    behave["scan"] = slow
    one = client.post("/api/sites/qasa/update").json()["pipeline"]["id"]       # already updating: reported
    res = client.post("/api/update-all").json()
    started = {p["site_slug"] for p in res["pipelines"]}
    assert started == {"samtrygg", "bostadsformedlingen"} and [s["site"] for s in res["skipped"]] == ["qasa"]
    assert "already updating" in res["skipped"][0]["reason"]
    running = client.get(f"/api/updates/{res['update_id']}").json()["pipelines"]
    assert len(running) == 2 and all(p["status"] == "running" for p in running)          # side by side
    gate["open"] = True
    done = [_wait(client, p["id"]) for p in res["pipelines"]] + [_wait(client, one)]
    assert all(p["status"] == "ok" for p in done)
    assert sum(p["steps"]["scan"]["counts"]["new"] for p in done[:2]) == 4
    assert client.get("/api/updates/00000000-0000-0000-0000-000000000000").status_code == 404


def test_the_batch_script_of_a_job_run(client, db_url, tmp_path, monkeypatch):
    import uuid

    from findhome.agentrun import launcher

    async def fake_start(_b, profile, params, kind):          # never a real agent from a test
        return {"id": str(uuid.uuid4()), "status": "running"}
    import shutil
    import subprocess

    cards = [{"source": {"site_slug": "qasa", "external_id": f"b{i}", "url": f"https://qasa.com/se/sv/home/9{i}",
                         "method": "agent_browser"}, "title": f"Fiktiv {i}", "rent_sek": 9000} for i in range(3)]
    client.post("/api/ingest/listings", json={"listings": cards})
    agent = str(uuid.uuid4())
    _sql(db_url, """INSERT INTO agent_runs (id, profile, command, run_dir, started_by, launcher, kind, status)
                    VALUES (%s, 'listing_details_batch', 'claude', 'runs/x', 'app', 'cli', 'job', 'running')""", (agent,))
    monkeypatch.setattr(launcher, "start", fake_start)
    monkeypatch.setattr("findhome.jobs.service.link_agent_run", lambda *a: _noop())
    client.post("/api/jobs/listing_details/run", json={"settings": {"subset": {"sites": ["qasa"]}, "n": 3},
                                                             "launcher": "cli"})
    run_id = _sql(db_url, "SELECT id FROM job_runs WHERE job_key = 'listing_details' ORDER BY started_at DESC LIMIT 1")[0]["id"]
    res = client.get(f"/api/job-runs/{run_id}/batch-script?run={agent}").json()
    assert res["pages"] == 3 and res["site"] == "qasa" and res["kind"] == "detail" and res["open"].startswith("https://")
    js = res["script"]
    assert '["description"]' in js and "/api/inbox/raw" in js and agent in js
    assert "https://qasa.com/se/sv/home/90" in js and "__next_f" in js                    # the site's own reader
    if shutil.which("node"):
        path = tmp_path / "b.js"
        path.write_text(js)
        assert subprocess.run(["node", "--check", str(path)], capture_output=True).returncode == 0
    two = client.post("/api/jobs/listing_status/run", json={"settings": {"subset": {"sites": ["qasa", "samtrygg"]}}})
    if two.status_code == 200:
        sid = _sql(db_url, "SELECT id FROM job_runs WHERE job_key = 'listing_status' ORDER BY started_at DESC LIMIT 1")[0]["id"]
        assert client.get(f"/api/job-runs/{sid}/batch-script?run={agent}").status_code == 409     # one site only


async def _noop():
    return None


def test_a_logged_out_status_batch_can_get_one_login_script(client, db_url, test_repo, monkeypatch):
    """The batch summary says whether the email login is set up; the login script holds a one-time code, one per job
    run; the code gives the fictional login once, only to the login page's origin (CORS included)."""
    import uuid

    from findhome.agentrun import launcher

    async def fake_start(_b, profile, params, kind):          # never a real agent from a test
        return {"id": str(uuid.uuid4()), "status": "running"}
    monkeypatch.setattr(launcher, "start", fake_start)
    monkeypatch.setattr("findhome.jobs.service.link_agent_run", lambda *a: _noop())
    from findhome.jobs import login
    login._tried.clear()
    login._codes.clear()

    card = {"source": {"site_slug": "bostadsformedlingen", "external_id": "x1", "method": "api",
                       "url": "https://bostad.stockholm.se/bostad/999001/"}, "title": "Fiktiv", "rent_sek": 9000}
    client.post("/api/ingest/listings", json={"listings": [card]})
    agent = str(uuid.uuid4())
    _sql(db_url, """INSERT INTO agent_runs (id, profile, command, run_dir, started_by, launcher, kind, status)
                    VALUES (%s, 'listing_status_batch', 'claude', 'runs/x', 'app', 'cli', 'job', 'running')""", (agent,))
    res = client.post("/api/jobs/listing_status/run", json={"settings": {"subset": {"sites": ["bostadsformedlingen"]},
                                                                          "n": 1}, "launcher": "cli"})
    assert res.status_code == 200, res.text
    run_id = _sql(db_url, "SELECT id FROM job_runs WHERE job_key = 'listing_status' ORDER BY started_at DESC LIMIT 1")[0]["id"]

    js = client.get(f"/api/job-runs/{run_id}/batch-script?run={agent}").json()["script"]
    assert '"login": "not_configured"' in js and "site_logins.env" in js                    # the hint for the error
    assert client.post(f"/api/job-runs/{run_id}/site-login?run={agent}").status_code == 409

    (test_repo / "config" / "site_logins.env").write_text(
        "BOSTADSFORMEDLINGEN_EMAIL=test@example.invalid\nBOSTADSFORMEDLINGEN_PASSWORD=not-a-real-password\n")
    assert '"login": "available"' in client.get(f"/api/job-runs/{run_id}/batch-script?run={agent}").json()["script"]
    got = client.post(f"/api/job-runs/{run_id}/site-login?run={agent}").json()
    assert got["origin"] == "https://login001.stockholm.se" and "not-a-real-password" not in got["script"]
    assert client.post(f"/api/job-runs/{run_id}/site-login?run={agent}").status_code == 409            # one per run
    code = next(iter(login._codes))
    pre = client.options(f"/api/site-login/{code}", headers={"origin": got["origin"]})
    assert pre.status_code == 204 and pre.headers["access-control-allow-origin"] == got["origin"]
    assert client.options(f"/api/site-login/{code}", headers={"origin": "https://bostad.stockholm.se"}).status_code == 403
    assert client.get(f"/api/site-login/{code}").status_code == 404                                 # no origin
    ok = client.get(f"/api/site-login/{code}", headers={"origin": got["origin"]})
    assert ok.json() == {"user": "test@example.invalid", "password": "not-a-real-password"}
    assert ok.headers["cache-control"] == "no-store"
    assert client.get(f"/api/site-login/{code}", headers={"origin": got["origin"]}).status_code == 404   # once
