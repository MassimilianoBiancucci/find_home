"""Jobs: subset preview, the in-app keyword job, the agent protocol (next / submit), precedence and undo."""
from __future__ import annotations

import pytest


def _listing(ext: str, description: str | None = None, flag: bool | None = None) -> dict:
    item = {"source": {"site_slug": "samtrygg", "external_id": ext, "method": "script",
                       "url": f"https://listing.invalid/{ext}"},
            "title": f"Fictional flat {ext}", "rent_sek": 9000 + int(ext), "attributes": {}}
    if description:
        item["description_excerpt"] = description
    if flag is not None:
        item["attributes"]["pets_flag"] = {"value": flag, "evidence": "badge"}
    return item


@pytest.fixture
def listings(client):
    res = client.post("/api/ingest/listings", json={"listings": [
        _listing("1", "Inga husdjur.", flag=True),      # conflict (site yes, text no)
        _listing("2", "Fin utsikt."),                   # unknown
        _listing("3", "Katter är välkomna."),           # yes (keywords)
        _listing("4", "Ljus trea."),                    # unknown
    ]}).json()
    return [i["short_id"] for i in res["items"]]


def _pet(client, sid):
    L = client.get(f"/api/listings/{sid}").json()["listing"]
    return L["pet_status"], L["pet_source"]


def test_jobs_listed_and_preview(client, listings):
    jobs = {j["key"]: j for j in client.get("/api/jobs").json()["items"]}
    assert set(jobs) >= {"pet_keywords", "pet_agent_check"}
    assert jobs["pet_agent_check"]["kind"] == "agent" and jobs["pet_agent_check"]["settings"]["n"] == 10
    prev = client.post("/api/jobs/pet_agent_check/preview", json={"settings": {}}).json()
    assert prev["count"] == 3                                   # 1 conflict + 2 unknown
    bad = client.post("/api/jobs/pet_agent_check/preview", json={"settings": {"subset": {"nope": 1}}})
    assert bad.status_code == 422
    assert client.patch("/api/jobs/pet_agent_check", json={"settings": {"n": 99}}).status_code == 422
    assert client.patch("/api/jobs/pet_agent_check", json={"settings": {"n": 2}}).json()["settings"]["n"] == 2


def test_keyword_job_respects_precedence(client, listings):
    client.post(f"/api/listings/{listings[2]}/pet", json={"status": "no", "note": "asked the landlord"})
    run = client.post("/api/jobs/pet_keywords/run", json={"settings": {"subset": {"short_ids": listings}}}).json()["run"]
    assert run["status"] == "ok" and run["counts"]["total"] == 4
    detail = client.get(f"/api/job-runs/{run['id']}").json()
    by = {i["short_id"]: i for i in detail["items"]}
    assert by[listings[2]]["outcome"] == "unchanged" and "user" in by[listings[2]]["note"]     # your answer kept
    assert by[listings[0]]["outcome"] == "unchanged"                                          # conflict untouched
    assert _pet(client, listings[2]) == ("no", "user")


def _rejected_by(client, sid):
    return next(r for r in client.get("/api/listings").json()["items"] if r["short_id"] == sid)["rejected_by"] or []


def test_a_pet_no_rejects_at_once(client):
    """A pet status decides the pet_status_exclude hard filter: every pet write scores the listing again."""
    sids = [i["short_id"] for i in client.post("/api/ingest/listings", json={"listings": [
        _listing("7", "Ljus trea."), _listing("8", "Ljus tvåa.")]}).json()["items"]]
    client.post("/api/scores/recompute", json={})
    assert "pet_status_exclude" not in _rejected_by(client, sids[0])
    client.post(f"/api/listings/{sids[0]}/pet", json={"status": "no", "note": "asked the landlord"})
    assert "pet_status_exclude" in _rejected_by(client, sids[0])                # your answer
    client.post(f"/api/listings/{sids[0]}/pet", json={"status": "unknown"})
    assert "pet_status_exclude" not in _rejected_by(client, sids[0])            # cleared: passes again
    run = client.post("/api/jobs/pet_agent_check/run", json={"settings": {"subset": {"short_ids": [sids[1]]}},
                                                             "launcher": "vscode"}).json()["run"]
    client.post(f"/api/job-runs/{run['id']}/next")
    client.post(f"/api/job-runs/{run['id']}/submit", json={"short_id": sids[1], "pet": "no",
                                                         "evidence": "Inga husdjur."})
    assert "pet_status_exclude" in _rejected_by(client, sids[1])                # the agent's answer
    item = client.get(f"/api/job-runs/{run['id']}").json()["items"][0]
    client.post(f"/api/job-items/{item['id']}/undo")
    assert "pet_status_exclude" not in _rejected_by(client, sids[1])            # undone


def test_agent_protocol_next_submit_undo(client, listings):
    # the VS Code launcher registers a waiting agent run; the test plays the agent through the protocol
    res = client.post("/api/jobs/pet_agent_check/run", json={"settings": {"n": 2}, "launcher": "vscode"})
    assert res.status_code == 200, res.text
    body = res.json()
    run_id = body["run"]["id"]
    assert body["agent"]["status"] == "waiting" and f"job_run={run_id}" in body["agent"]["prompt"]
    assert client.post("/api/jobs/pet_agent_check/run", json={}).status_code == 409        # one at a time

    first = client.post(f"/api/job-runs/{run_id}/next").json()["item"]
    assert first["urls"][0].startswith("https://listing.invalid/")
    bad = client.post(f"/api/job-runs/{run_id}/submit", json={"short_id": first["short_id"], "pet": "no"})
    assert bad.status_code == 422 and "evidence" in bad.json()["detail"]
    ok = client.post(f"/api/job-runs/{run_id}/submit", json={
        "short_id": first["short_id"], "pet": "ask", "evidence": "Husdjur efter överenskommelse.",
        "url": first["urls"][0]}).json()
    assert ok["outcome"] == "changed" and _pet(client, first["short_id"]) == ("ask", "agent")
    second = client.post(f"/api/job-runs/{run_id}/next").json()["item"]
    client.post(f"/api/job-runs/{run_id}/submit", json={"short_id": second["short_id"], "pet": "unknown"})
    assert client.post(f"/api/job-runs/{run_id}/next").json()["item"] is None               # n = 2 → done
    detail = client.get(f"/api/job-runs/{run_id}").json()
    assert detail["status"] == "ok" and detail["counts"]["changed"] == 1 and detail["counts"]["unchanged"] == 1
    item = next(i for i in detail["items"] if i["outcome"] == "changed")
    before = item["before"]["pet_status"]
    assert client.post(f"/api/job-items/{item['id']}/undo").status_code == 200
    assert _pet(client, first["short_id"])[0] == before
    assert client.post(f"/api/job-items/{item['id']}/undo").status_code == 409

    import shutil

    from findhome.core.paths import repo_root
    run_dir = client.get(f"/api/agent-runs/{body['agent']['id']}").json()["run_dir"]
    shutil.rmtree(repo_root() / run_dir, ignore_errors=True)


def test_one_running_execution_per_job_and_site(client, listings, db_url):
    import asyncio

    import psycopg
    from psycopg.rows import dict_row

    from findhome.api.state import bundle
    from findhome.jobs.service import JobError, create_run

    async def start(sites):
        async with await psycopg.AsyncConnection.connect(db_url, row_factory=dict_row) as conn:
            try:
                run = await create_run(conn, "listing_details", bundle().config_hash, {"subset": {"sites": sites}})
                await conn.commit()
                return run["sites"]
            except JobError as exc:
                return str(exc)
    assert asyncio.run(start(["samtrygg"])) == ["samtrygg"]
    assert asyncio.run(start(["qasa"])) == ["qasa"]                       # another site: side by side
    assert "already running on samtrygg" in asyncio.run(start(["samtrygg", "homeq"]))
    assert "already running" in asyncio.run(start([]))                    # every site overlaps both


def test_pet_text_rules_first_then_batches_of_stored_text(client, db_url, monkeypatch):
    from findhome.agentrun import launcher

    res = client.post("/api/ingest/listings", json={"listings": [
        _listing("11", "Katter är välkomna."),           # the keyword rules decide it: yes
        _listing("12", "Kan fungera för den med en katt, prata med värden först."),
        _listing("13", "Ljus trea med balkong."),
        _listing("14"),                                  # no stored text: not taken
    ]}).json()
    sids = [i["short_id"] for i in res["items"]]
    import psycopg

    with psycopg.connect(db_url, autocommit=True) as c:           # make the rules' answer reach only now
        c.execute("UPDATE listings SET pet_status = 'unknown', pet_source = NULL, pet_evidence = NULL "
                  "WHERE short_id = ANY(%s)", (sids,))
    started = []

    async def fake_start(_b, profile, params, kind):
        started.append(profile)
        return {"id": "00000000-0000-0000-0000-00000000abcd", "status": "running"}
    monkeypatch.setattr(launcher, "start", fake_start)
    monkeypatch.setattr("findhome.jobs.service.link_agent_run", lambda *a: _noop())
    subset = {"short_ids": sids, "pet_status": ["unknown"], "has_description": True}
    pre = client.post("/api/jobs/pet_text/preview", json={"settings": {"subset": subset}}).json()
    assert pre["count"] == 3                                                  # the one without text is left out
    run = client.post("/api/jobs/pet_text/run", json={"settings": {"subset": subset}}).json()["run"]
    assert started == ["pet_text"] and _pet(client, sids[0]) == ("yes", "keywords")
    batch = client.post(f"/api/job-runs/{run['id']}/next?batch=10").json()["items"]
    assert {b["short_id"] for b in batch} == set(sids[1:3])                   # the rules' answer is not handed out
    assert all("description" in b for b in batch) and any("katt" in b["description"] for b in batch)
    no_quote = client.post(f"/api/job-runs/{run['id']}/submit", json={"short_id": sids[1], "pet": "ask"})
    assert no_quote.status_code == 422
    assert client.post(f"/api/job-runs/{run['id']}/submit", json={
        "short_id": sids[1], "pet": "ask", "evidence": "Kan fungera för den med en katt, prata med värden först."}).status_code == 200
    assert client.post(f"/api/job-runs/{run['id']}/submit", json={"short_id": sids[2], "pet": "unknown"}).status_code == 200
    assert client.post(f"/api/job-runs/{run['id']}/next?batch=10").json()["items"] == []
    assert _pet(client, sids[1]) == ("ask", "agent")


async def _noop():
    return None
