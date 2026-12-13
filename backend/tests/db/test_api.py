import os
import time
from pathlib import Path

from findhome.core.paths import repo_root
from findhome.db.migrate import status

REPO = Path(__file__).resolve().parents[3]


def test_migrations_up_to_date(db_url):
    st = status(db_url)
    assert st.applied and not st.pending and not st.changed


def test_health(client):
    body = client.get("/health").json()
    assert body["status"] == "ok" and body["db"] is True and body["config_hash"]


def test_ingest_idempotent_and_cross_site_dedupe(client, sample_listings):
    first = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()
    assert (first["created"], first["duplicate"]) == (3, 1)
    dup = next(i for i in first["items"] if i["external_id"] == "b-77")
    orig = next(i for i in first["items"] if i["external_id"] == "q-1001")
    assert dup["short_id"] == orig["short_id"]
    again = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()
    assert again["unchanged"] == 4 and again["created"] == again["updated"] == 0
    detail = client.get(f"/api/listings/{orig['short_id']}").json()
    assert {s["site_slug"] for s in detail["sources"]} == {"qasa", "blocket-bostad"}
    assert detail["listing"]["pet_status"] == "ask"        # not downgraded by blocket's "unknown"


def test_ingest_reads_the_build_year_from_the_ads_words(client, sample_listings):
    words = dict(sample_listings[0], description_excerpt="Ljus tvåa. Fastigheten är byggd år 1954. Stambyte 2008.")
    words.pop("build_year", None)
    sid = client.post("/api/ingest/listings", json={"listings": [words]}).json()["items"][0]["short_id"]
    L = client.get(f"/api/listings/{sid}").json()["listing"]
    assert L["build_year"] == 1954 and L["attributes"]["build_year_quote"] == "Fastigheten är byggd år 1954."
    assert L["building_age"] == "post_war"
    again = client.post("/api/ingest/listings", json={"listings": [words]}).json()
    assert again["unchanged"] == 1                             # the rule is not a change of the ad


def test_change_detected_per_source(client, sample_listings):
    client.post("/api/ingest/listings", json={"listings": sample_listings})
    changed = dict(sample_listings[3], rent_sek=18500)
    res = client.post("/api/ingest/listings", json={"listings": [changed]}).json()
    assert res["updated"] == 1
    sid = res["items"][0]["short_id"]
    assert client.get(f"/api/listings/{sid}").json()["listing"]["rent_sek"] == 18500


def test_status_feedback_and_scores(client, sample_listings):
    items = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()["items"]
    ids = {i["external_id"]: i["short_id"] for i in items}
    assert client.post(f"/api/listings/{ids['q-1002']}/status", json={"status": "shortlisted"}).status_code == 200
    assert client.post(f"/api/listings/{ids['q-1002']}/status", json={"status": "bogus"}).status_code == 422
    ok = client.post(f"/api/listings/{ids['q-1002']}/feedback", json={"polarity": "like", "tags": ["bright", "balcony"]})
    assert ok.status_code == 200
    bad = client.post(f"/api/listings/{ids['q-1002']}/feedback", json={"polarity": "like", "tags": ["nope"]})
    assert bad.status_code == 422
    res = client.post("/api/scores/recompute", json={}).json()
    assert res["scored"] == 3 and res["rejected"] == 1
    rows = client.get("/api/listings").json()["items"]
    rejected = next(r for r in rows if r["short_id"] == ids["s-9"])
    assert rejected["score"] is None and "pet_status_exclude" in rejected["rejected_by"]
    assert rows[0]["score"] is not None
    # the Feedback column: your latest feedback, else the guess (none below 3 judged homes)
    liked = next(r for r in rows if r["short_id"] == ids["q-1002"])
    assert liked["feedback_last"]["polarity"] == "like" and liked["feedback_last"]["tags"] == ["bright", "balcony"]
    assert liked["feedback_guess"] is None
    assert rejected["feedback_last"] is None and rejected["feedback_guess"] is None
    assert liked["feedback_auto_tags"] == [] and isinstance(rejected["feedback_auto_tags"], list)


def test_commute_dry_run_and_estimates(client, sample_listings):
    sid = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()["items"][0]["short_id"]
    dry = client.post("/api/commute/compute", json={"short_ids": [sid], "dry_run": True}).json()
    r = dry["results"][sid]
    assert r["calls"] == 0 and "work-main" in r["missing_coords"]        # address is TODO(user)
    real = client.post("/api/commute/compute", json={"short_ids": [sid]}).json()["results"][sid]
    assert real["windows_stored"] > 0 and real["estimated"] > 0
    items = client.get(f"/api/commute/{sid}").json()["items"]
    assert {i["point_id"] for i in items} == {"stockholm-central"}
    assert all(i["provider"] == "haversine" for i in items)
    client.post("/api/scores/recompute", json={"short_ids": [sid]})
    digest = client.get(f"/api/digest/listing/{sid}").text
    assert digest.startswith(sid) and "stockholm-central" in digest and "score" in digest


def test_history_digest_sections(client, sample_listings):
    items = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()["items"]
    sid = items[2]["short_id"]
    client.post(f"/api/listings/{sid}/status", json={"status": "rejected"})
    client.post(f"/api/listings/{sid}/feedback", json={"polarity": "dislike", "tags": ["no_pets", "too_small", "bright"]})
    text = client.get("/api/digest/history").text
    for section in ("## Profile", "## Traits from your feedback", "## Pipeline", "## Rejected", "## Seen per site",
                    "## Pet policy to clarify", "## To evaluate"):
        assert section in text
    assert "no_pets×1" in text and sid in text
    # a tag counts on its own side: a disliked home can still be bright
    assert "- liked: bright×1" in text and "bright" not in text.split("- disliked:")[1].split("\n")[0]
    assert len(text.encode()) < 8000


def test_sites_and_scan_guards(client):
    sites = {s["slug"]: s for s in client.get("/api/sites").json()["items"]}
    assert {"qasa", "blocket-bostad", "homeq", "samtrygg", "bostadsformedlingen"} <= set(sites)
    assert sites["qasa"]["status"] == "active"
    assert sites["blocket-bostad"]["role"] == "origin" and sites["homeq"]["role"] == "origin"
    # Qasa keeps a scanner.py but refuses scripts (429): the scripted scan is off with a reason, the browser is on
    qasa = sites["qasa"]["scan"]
    assert qasa["script"]["enabled"] is False and "429" in qasa["script"]["reason"]
    assert qasa["browser"]["enabled"] is True and qasa["browser"]["max_pages"] == 20
    res = client.post("/api/scans", json={"site": "qasa"})
    assert res.status_code == 422 and "429" in res.json()["detail"]
    assert client.get("/api/runs").json()["scan_runs"] == []          # refused before any run row
    res = client.post("/api/scans", json={"site": "blocket-bostad", "dry_run": True})
    assert res.status_code == 422 and "origin-only" in res.json()["detail"]
    assert all(r["site"] != "qasa" for r in client.post("/api/scans", json={"site": "all"}).json()["results"])


def test_scan_qasa_with_mocked_http(client, monkeypatch):
    """Full scan path (fetch → parse → enrich new → ingest) with Qasa fixtures instead of the network."""
    import importlib.util

    import httpx

    from findhome.scanning import runner

    fix = REPO / "backend" / "tests" / "fixtures" / "qasa"
    spec = importlib.util.spec_from_file_location("qasa_scanner_db", REPO / "sites" / "qasa" / "scanner.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)

    def handler(request):
        if "/home/" in request.url.path:
            return httpx.Response(200, text=(fix / "detail_page.html").read_text())
        page = int(request.url.params.get("page", 1))
        return httpx.Response(200, text=(fix / "search_page.html").read_text() if page == 1 else "<html></html>")

    def fake_make(site):
        return mod.QasaScanner(site, client=httpx.AsyncClient(transport=httpx.MockTransport(handler)), save_raw=False)

    from findhome.config.models import SiteConfig

    monkeypatch.setattr(SiteConfig, "script_scan", lambda self: (True, None))   # the HTTP path, as if allowed
    monkeypatch.setattr(runner, "make_scanner", fake_make)
    monkeypatch.setattr(runner.asyncio, "sleep", _no_sleep)
    dry = client.post("/api/scans", json={"site": "qasa", "dry_run": True}).json()["results"][0]
    assert dry["parsed"] == 3 and dry["details_read"] == 0 and len(dry["preview"]) == 3   # details disabled for qasa
    assert client.get("/api/listings").json()["items"] == []          # dry run stores nothing
    real = client.post("/api/scans", json={"site": "all"}).json()["results"][0]
    assert real["new"] == 3, real
    again = client.post("/api/scans", json={"site": "qasa"}).json()["results"][0]
    assert again["unchanged"] == 3


async def _no_sleep(_s):
    return None


def test_evaluations_and_exists(client, sample_listings):
    items = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()["items"]
    sid = items[0]["short_id"]
    ev = {"short_id": sid, "summary": "Bright two-room flat, pets negotiable.", "pros": ["balcony"],
          "cons": ["second-hand 12 months"], "questions_for_landlord": ["Are two indoor cats OK?"],
          "pet_status": "ask", "pet_evidence": "Husdjur enligt överenskommelse"}
    assert client.post("/api/ingest/evaluations", json={"evaluations": [ev]}).status_code == 200
    full = client.get(f"/api/digest/listing/{sid}", params={"full": "true"}).text
    assert "eval: Bright" in full and "? Are two indoor cats OK?" in full
    assert client.get("/api/listings/exists", params={"site": "qasa", "ref": "q-1001"}).json()["exists"] is True
    assert client.get("/api/listings/exists", params={"site": "qasa", "ref": "zzz"}).json()["exists"] is False


def test_config_patch_via_api_changes_hash(client):
    h1 = client.get("/api/config").json()["config_hash"]
    res = client.patch("/api/config/profile", json={"ops": [
        {"op": "replace", "path": "/kinds/rent/hard_filters/max_rent_sek", "value": 16000}]})
    assert res.status_code == 200 and res.json()["config_hash"] != h1
    assert "max_rent_sek: 16000" in client.get("/api/config/profile").json()["text"]
    bad = client.patch("/api/config/locations", json={"ops": [
        {"op": "replace", "path": "/points/0/category", "value": "nope"}]})
    assert bad.status_code == 422 and bad.json()["errors"]


def test_map_endpoints(client, sample_listings):
    client.post("/api/ingest/listings", json={"listings": sample_listings})
    pts = client.get("/api/map/points").json()
    central = next(f for f in pts["features"] if f["properties"]["id"] == "stockholm-central")
    assert central["geometry"]["coordinates"] == [18.0586, 59.3303]
    feats = client.get("/api/map/listings").json()["features"]
    assert len(feats) == 3
    # the map draws a glow on the homes still "new" whose ad is open: both are in the properties
    assert all(f["properties"]["status"] == "new" and f["properties"]["ad_open"] is True for f in feats)


def test_agent_run_launch_and_log(client):
    started = client.post("/api/agent-runs", json={"profile": "test_echo"})
    assert started.status_code == 200, started.text
    run = started.json()
    for _ in range(50):
        runs = client.get("/api/runs").json()["agent_runs"]
        if runs and runs[0]["status"] != "running":
            break
        time.sleep(0.1)
    assert runs[0]["status"] == "ok" and runs[0]["exit_code"] == 0
    run_dir = repo_root() / run["run_dir"]
    try:
        log = (run_dir / "log.jsonl").read_text()
        assert "prompt chars" in log
        assert (run_dir / "context" / "history_digest.md").exists()
        assert (run_dir / "scratchpad.md").read_text().startswith("# Scratchpad")
    finally:
        import shutil
        shutil.rmtree(run_dir, ignore_errors=True)
    assert client.post("/api/agent-runs", json={"profile": "missing"}).status_code == 409


def test_inbox_import_and_state(client, monkeypatch, tmp_path):
    """Claude-desktop flow: extract.js output dropped in inbox/ → imported → runs/state/qasa.json updated."""
    import importlib.util
    import json

    from findhome import inbox

    monkeypatch.setattr(inbox, "inbox_dir", lambda: tmp_path / "inbox")
    monkeypatch.setattr(inbox, "state_dir", lambda: tmp_path / "state")
    spec = importlib.util.spec_from_file_location("qasa_inbox_t", REPO / "sites" / "qasa" / "scanner.py")
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    nodes, _ = mod.search_documents((REPO / "backend" / "tests" / "fixtures" / "qasa" / "search_page.html").read_text())
    (tmp_path / "inbox").mkdir()
    (tmp_path / "inbox" / "qasa-20261031T200000Z-p1.json").write_text(json.dumps(
        {"site": "qasa", "parser": "qasa", "source": "agent_browser", "page": 1, "docs": nodes}))
    (tmp_path / "inbox" / "bad.json").write_text('{"docs": [1, 2]}')
    res = client.post("/api/inbox/import").json()["results"]
    ok = next(r for r in res if r["file"].startswith("qasa"))
    bad = next(r for r in res if r["file"] == "bad.json")
    assert ok["created"] == 3 and "parser" in bad["error"]
    assert (tmp_path / "inbox" / "processed" / "qasa-20261031T200000Z-p1.json").exists()
    assert (tmp_path / "inbox" / "failed" / "bad.error.txt").exists()
    state = json.loads((tmp_path / "state" / "qasa.json").read_text())
    assert state["known_listings"] == 3 and state["last_published"] == "2026-10-31T14:24:45Z"
    assert state["scan_urls"][0].startswith("https://qasa.com/se/sv/find-home?") and len(state["scan_urls"]) == 20
    rows = client.get("/api/listings").json()["items"]
    assert {r["short_id"] for r in rows} and all(r["status"] == "new" for r in rows)
    again = client.post("/api/inbox/import").json()["results"]
    assert again == []


def test_background_recompute_analyses_then_scores(client, db_url, sample_listings):
    client.post("/api/ingest/listings", json={"listings": sample_listings})
    st = client.post("/api/scores/recompute", json={"background": True}).json()
    assert st["running"] is True
    for _ in range(100):
        st = client.get("/api/scores/recompute/status").json()
        if not st["running"]:
            break
        time.sleep(0.1)
    assert st["phase"] == "done" and st["error"] is None, st
    items = client.get("/api/listings").json()["items"]
    assert st["result"]["scored"] == len(items)
    # every passing home with coordinates was analysed, or reported as failed when the test repo has no geodata for it
    import psycopg
    from psycopg.rows import dict_row

    from findhome.api.state import bundle
    from findhome.rescore import passes

    with psycopg.connect(db_url, row_factory=dict_row) as c:
        rows = c.execute("SELECT * FROM listings WHERE status <> 'archived'").fetchall()
    assert st["result"]["analysed"] + st["result"]["failed"] == sum(
        1 for L in rows if L["lat"] is not None and passes(bundle(), L))
    assert client.post("/api/scores/recompute", json={}).json()["scored"] == len(items)   # the synchronous path stays


def test_connectivity_minutes_per_period_and_reach_piece(client):
    import psycopg

    from findhome.api.state import bundle
    from findhome.domain import connectivity as cn

    b = bundle()
    pid = next(p.id for p in b.locations.points if p.enabled)
    rows = [("Z1", "weekday", "am", 20), ("Z1", "weekday", "pm", 40), ("Z2", "weekday", "pm", 70)]
    with psycopg.connect(os.environ["FINDHOME_DATABASE_URL"], autocommit=True) as conn:
        for zid, day, win, m in rows:
            conn.execute("INSERT INTO zone_commute (inputs_hash, zone_id, point_id, direction, day_type, window_label,"
                         " window_weight, provider, minutes) VALUES (%s, %s, %s, 'to_point', %s, %s, 1, 'test', %s)",
                         (cn.inputs_hash(b), zid, pid, day, win, m))
    every = client.get("/api/connectivity/minutes").json()
    assert [p["key"] for p in every["periods"]] == ["weekday|am", "weekday|pm"]
    assert every["zones"]["Z1"]["by_point"][pid] == 30.0 and pid in {p["id"] for p in every["points"]}
    am = client.get("/api/connectivity/minutes", params={"window": "weekday|am"}).json()
    assert am["window"] == "weekday|am" and set(am["zones"]) == {"Z1"} and am["zones"]["Z1"]["by_point"][pid] == 20.0
    assert client.get("/api/connectivity/minutes", params={"window": "weekday|night"}).status_code == 404
    res = client.patch("/api/config/search_area", json={"ops": [{"op": "replace", "path": "/pieces", "value": [
        {"id": "reach-1", "kind": "zones", "source": "reach", "zones": [],
         "reach": {"from": "weighted", "max_min": 35, "window": "weekday|am"}}]}]})
    assert res.status_code == 200, res.text
    bad = client.patch("/api/config/search_area", json={"ops": [{"op": "replace", "path": "/pieces/0/reach/max_min", "value": 0}]})
    assert bad.status_code == 422


def test_area_region_follows_the_saved_search_area(client):
    before = client.get("/api/area/region")
    assert before.status_code == 404 or before.json()["source"] == "zones"      # no search area: the analysed zones
    square = {"type": "Polygon", "coordinates": [[[18.0, 59.3], [18.1, 59.3], [18.1, 59.35], [18.0, 59.35], [18.0, 59.3]]]}
    res = client.patch("/api/config/search_area", json={"ops": [{"op": "replace", "path": "/pieces", "value": [
        {"id": "core", "kind": "shape", "source": "polygon", "geometry": square}]}]})
    assert res.status_code == 200, res.text
    r = client.get("/api/area/region").json()
    assert r["source"] == "search_area" and r["outline"]["type"] == "Polygon" and r["mask"]["type"] == "Polygon"
    xs = [x for x, _ in r["outline"]["coordinates"][0]]
    assert 17.99 < min(xs) and max(xs) < 18.11
