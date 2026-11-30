"""Exact routes for the best homes: only homes at or above the threshold, cached trips are free, the reach turns
exact, and the job's preview counts the calls without spending any (fictional listings; ResRobot is faked)."""
from __future__ import annotations

import asyncio

import psycopg
import pytest
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb


def _sql(db_url, sql, params=()):
    with psycopg.connect(db_url, row_factory=dict_row, autocommit=True) as c:
        cur = c.execute(sql, params)
        return cur.fetchall() if cur.description else None


@pytest.fixture
def faked(monkeypatch):
    """House analyses stubbed (an empty payload under a fixed version) and ResRobot faked: 25 min per trip, cached."""
    from findhome import routes_exact
    from findhome.api.routers import house
    from findhome.domain.probe import _cache_put, trip_key

    calls: list[str] = []

    async def fake_payload(conn, b, L):
        await conn.execute("""INSERT INTO listing_location (listing_id, version, payload) VALUES (%s, 'v-fict', %s)
                              ON CONFLICT DO NOTHING""",
                           (L["id"], Jsonb({"zone": {"id": "z-fict"}, "walks": {}, "transport": 50.0, "services": 60.0})))
        row = await (await conn.execute("SELECT payload FROM listing_location WHERE listing_id = %s",
                                        (L["id"],))).fetchone()
        return row["payload"]

    async def fake_trips(conn, reg, b, origin, dests, today=None):
        for d in dests:
            calls.append(d.id)
            await _cache_put(conn, trip_key(origin, d), "resrobot", 25.0, {"minutes": 25.0}, 30)
        return []
    monkeypatch.setattr(house, "house_payload", fake_payload)
    monkeypatch.setattr(routes_exact, "trips_to", fake_trips)
    monkeypatch.setattr("findhome.zone.house.version", lambda b, lat, lon: "v-fict")
    return calls


def _seed(client, db_url):
    from findhome.api.state import bundle

    cards = [{"source": {"site_slug": "samtrygg", "external_id": f"r{i}", "url": f"https://listing.invalid/r{i}",
                         "method": "script"}, "title": f"Fiktiv {i}", "address_raw": f"Påhittad gata {i}, Exempelby",
              "rent_sek": 11000, "rooms_rok": 2, "size_m2": 50, "lat": 59.27 + i / 100, "lon": 18.08} for i in range(3)]
    ids = [i["short_id"] for i in client.post("/api/ingest/listings", json={"listings": cards}).json()["items"]]
    rows = {r["short_id"]: r["id"] for r in _sql(db_url, "SELECT id, short_id FROM listings")}
    _sql(db_url, "TRUNCATE scores")
    for sid, total in zip(ids, (0.85, 0.5, 0.9), strict=True):
        _sql(db_url, "INSERT INTO scores (listing_id, config_hash, total, breakdown) VALUES (%s, %s, %s, '{}')",
             (rows[sid], bundle().config_hash, total))
        _sql(db_url, "INSERT INTO listing_location (listing_id, version, payload) VALUES (%s, 'v-fict', %s)",
             (rows[sid], Jsonb({"zone": {"id": "z-fict"}, "walks": {}, "scores": {"estimated": True}})))
    _sql(db_url, "UPDATE listings SET status = 'rejected' WHERE short_id = %s", (ids[2],))      # yours: skipped
    return ids, rows


def test_routes_only_above_the_threshold_cached_trips_free_and_exact_after(client, db_url, faked):
    from findhome.api.state import bundle
    from findhome.routes_exact import compute_routes

    ids, rows = _seed(client, db_url)
    pre = client.post("/api/jobs/routes_exact/preview", json={"settings": {}}).json()
    assert pre["count"] == 1 and pre["items"][0]["short_id"] == ids[0] and pre["calls"] == 1     # one point has coords
    assert faked == []                                                                        # the preview spent nothing

    async def go(**kw):
        async with await psycopg.AsyncConnection.connect(db_url, row_factory=dict_row) as conn:
            res = await compute_routes(conn, None, 0.70, bundle(), **kw)
            await conn.commit()
            return res
    assert asyncio.run(go(dry=True)) == {"threshold": 0.70, "listings": 1, "calls": 1, "points": 1}
    res = asyncio.run(go())
    assert res["done"] == 1 and res["calls"] == 1 and faked == ["stockholm-central"]
    assert res["listings"][0]["short_id"] == ids[0]
    reach = _sql(db_url, "SELECT payload->'scores' AS s FROM listing_location WHERE listing_id = %s", (rows[ids[0]],))[0]["s"]
    assert reach["reach_minutes"]["stockholm-central"] == [25.0, "house_trip"]
    _sql(db_url, "UPDATE scores SET total = 0.85 WHERE listing_id = %s", (rows[ids[0]],))   # whatever the re-score gave
    again = asyncio.run(go())
    assert again["calls"] == 0 and faked == ["stockholm-central"]                           # cached: no new call
    assert asyncio.run(go(budget=0, dry=False))["calls"] == 0


def test_a_budget_leaves_homes_for_later(client, db_url, faked):
    from findhome.api.state import bundle
    from findhome.routes_exact import compute_routes

    _seed(client, db_url)

    async def go():
        async with await psycopg.AsyncConnection.connect(db_url, row_factory=dict_row) as conn:
            return await compute_routes(conn, None, 0.70, bundle(), budget=0)
    res = asyncio.run(go())
    assert res["skipped_budget"] == 1 and res["done"] == 0 and faked == []
