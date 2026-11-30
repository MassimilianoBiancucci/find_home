"""Scores on complete data: the passing homes get their house analysis then a score, a details read re-scores at once,
and Recompute's scopes count before they write (fictional listings; the house analysis is stubbed)."""
from __future__ import annotations

import asyncio
import uuid

import psycopg
import pytest
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

URL = "https://www.samtrygg.se/object/fict0002/stockholm/exempelby/exempelvagen-14/2-rok"


def _sql(db_url, sql, params=()):
    with psycopg.connect(db_url, row_factory=dict_row, autocommit=True) as c:
        cur = c.execute(sql, params)
        return cur.fetchall() if cur.description else None


def _card(ext: str, rooms: float, **kw) -> dict:
    return {"source": {"site_slug": "samtrygg", "external_id": ext, "url": URL.replace("fict0002", ext),
                       "method": "agent_browser"},
            "title": f"Exempelvägen {ext}", "address_raw": f"Exempelvägen {ext[1:]}, Exempelby", "area": "Exempelby",
            "rent_sek": 12000, "rooms_rok": rooms, "size_m2": 50, "lat": 59.27, "lon": 18.08, **kw}


@pytest.fixture
def analyses(monkeypatch):
    """house_payload stubbed: stores an empty analysis under the real version, records whose it computed."""
    from findhome.api.routers import house
    from findhome.zone.house import version

    done: list[str] = []

    async def fake(conn, b, L):
        done.append(L["short_id"])
        ver = version(b, float(L["lat"]), float(L["lon"]))
        await conn.execute("INSERT INTO listing_location (listing_id, version, payload) VALUES (%s, %s, %s)",
                           (L["id"], ver, Jsonb({"zone": {"id": "z-fict"}, "walks": {}})))
        return {}
    monkeypatch.setattr(house, "house_payload", fake)
    monkeypatch.setattr("findhome.zone.house.version", lambda b, lat, lon: "v-fict")
    return done


def _ingest(client, *cards) -> list[str]:
    return [i["short_id"] for i in client.post("/api/ingest/listings", json={"listings": list(cards)}).json()["items"]]


def test_refresh_analyses_the_passing_homes_and_scores_all(client, db_url, analyses):
    from findhome.api.state import bundle
    from findhome.rescore import refresh_listings

    ok, small = _ingest(client, _card("f1", 2), _card("f2", 1))           # min_rooms_rok 2 rejects the second
    ids = [r["id"] for r in _sql(db_url, "SELECT id FROM listings WHERE short_id = ANY(%s)", ([ok, small],))]
    _sql(db_url, "TRUNCATE scores")

    async def go():
        async with await psycopg.AsyncConnection.connect(db_url, row_factory=dict_row) as conn:
            res = await refresh_listings(conn, ids, b=bundle())
            await conn.commit()
            return res
    res = asyncio.run(go())
    assert analyses == [ok] and res["analysed"] == 1 and res["scored"] == 2 and res["rejected"] == 1
    scores = {r["short_id"]: r for r in _sql(db_url, """SELECT l.short_id, s.rejected_by FROM scores s
                                                        JOIN listings l ON l.id = s.listing_id""")}
    assert scores[ok]["rejected_by"] == [] and "min_rooms_rok" in scores[small]["rejected_by"]


def test_a_details_read_rescores_at_once(client, db_url, analyses):
    from findhome.config.store import get_store
    from findhome.config.writer import apply_ops

    store = get_store()
    apply_ops("profile", [{"op": "replace", "path": "/kinds/rent/hard_filters/move_in_to", "value": "2026-12-31"}],
              store.cdir, store.sdir)
    store.reload()
    sid = _ingest(client, _card("f3", 2))[0]
    run = str(uuid.uuid4())
    _sql(db_url, """INSERT INTO agent_runs (id, profile, command, run_dir, started_by, launcher, kind, status, site_slug)
                    VALUES (%s, 'listing_details', 'claude', 'runs/fictional', 'app', 'cli', 'job', 'running',
                    'samtrygg')""", (run,))
    jr = _sql(db_url, """INSERT INTO job_runs (job_key, settings, counts, agent_run_id) VALUES
                         ('listing_details', '{}', '{}', %s) RETURNING id""", (run,))[0]["id"]
    lid = _sql(db_url, "SELECT id FROM listings WHERE short_id = %s", (sid,))[0]["id"]
    _sql(db_url, "INSERT INTO job_items (job_run_id, listing_id, position, state) VALUES (%s, %s, 0, 'leased')",
         (jr, lid))
    client.post("/api/scores/recompute", json={"short_ids": [sid]})
    assert client.get(f"/api/listings/{sid}").json()["score"]["rejected_by"] == []
    ok = client.post(f"/api/job-runs/{jr}/submit", json={
        "short_id": sid, "fields": {"available_from": "2027-03-01"},
        "field_evidence": {"available_from": "Tillträde 1 mars 2027."}})
    assert ok.status_code == 200
    assert client.get(f"/api/listings/{sid}").json()["score"]["rejected_by"] == ["move_in_to"]


def test_recompute_scopes_count_and_dry_writes_nothing(client, db_url, analyses):
    a, b_, c = _ingest(client, _card("f4", 2), _card("f5", 2), _card("f6", 1))
    _sql(db_url, "UPDATE listings SET status = 'rejected' WHERE short_id = %s", (b_,))
    _sql(db_url, "TRUNCATE scores")
    counts = {s: client.post("/api/scores/recompute", json={"scope": s, "dry": True}).json()
              for s in ("new", "active", "all")}
    assert counts["all"]["listings"] == 3 and counts["active"]["listings"] == 2 and counts["new"]["listings"] == 2
    assert counts["new"]["analyses"] == 1 and counts["new"]["resrobot"] == 0 and counts["new"]["geocode"] == 0
    assert not _sql(db_url, "SELECT 1 FROM scores") and not _sql(db_url, "SELECT 1 FROM listing_location")
    assert client.post("/api/scores/recompute", json={"scope": "nope", "dry": True}).status_code == 422
