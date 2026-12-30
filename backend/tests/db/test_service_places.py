"""Excluding and choosing nearby services: saved, applied to the viewed home at once and to the others in the
background, and never undone by an analysis computed from older corrections (fictional homes and places)."""
from __future__ import annotations

import time

import pytest
from test_refresh import _card, _ingest, _sql

PLACES = {"n1": ("Kiosk", 2.0), "n2": ("Market", 4.0), "n3": ("Hall", 9.0)}


@pytest.fixture
def places(monkeypatch):
    """Three groceries near every home; house_analysis is stubbed to read them with the corrections it is given."""
    from findhome import service_places as sp
    from findhome.api.routers import house

    def analysis(_b, _zones, lat, lon, excluded, choices):
        near = [{"id": i, "name": n, "minutes": m} for i, (n, m) in PLACES.items() if i not in excluded]
        used = next((p for p in near if p["id"] == choices.get("grocery")), near[0] if near else {})
        return {"zone": {"id": "z-fict"}, "transport": None, "services": None if not near else 100 - used["minutes"],
                "station_walks": {}, "place_ids": [p["id"] for p in near],
                "excluded_ids": [i for i in PLACES if i in excluded], "choices": choices,
                "walks": {"grocery": {"nearby": near, "target_id": used.get("id"), "minutes": used.get("minutes")}}}
    monkeypatch.setattr(house, "load_zones", lambda: object())
    monkeypatch.setattr(house.zh, "house_analysis", analysis)
    monkeypatch.setattr(house.zh, "version", lambda b, lat, lon: "v-fict")
    monkeypatch.setattr(sp, "find_place", lambda b, i: {"poi_id": i, "category": "grocery", "name": PLACES[i][0],
                                                        "lat": 59.3, "lon": 18.0} if i in PLACES else None)


def _used(db_url) -> dict[str, str]:
    return {r["short_id"]: r["used"] for r in _sql(db_url, """SELECT l.short_id,
        ll.payload->'walks'->'grocery'->>'target_id' AS used FROM listing_location ll JOIN listings l ON l.id = ll.listing_id""")}


def _wait(client) -> None:
    for _ in range(100):
        if client.get("/api/services/exclusions").json()["updating"] == 0:
            return
        time.sleep(0.05)
    raise AssertionError("the queue did not finish")


def test_exclude_choose_and_restore(client, db_url, places):
    a, b = _ingest(client, _card("f1", 2), _card("f2", 3))
    client.post("/api/scores/recompute", json={"background": True})
    for _ in range(100):
        if not client.get("/api/scores/recompute/status").json()["running"]:
            break
        time.sleep(0.05)
    assert _used(db_url) == {a: "n1", b: "n1"}

    # a choice: this home only
    assert client.put(f"/api/listings/{a}/services/grocery", json={"poi_id": "n3"}).json() == {"updating": 0}
    assert _used(db_url) == {a: "n3", b: "n1"}

    # excluding the chosen place clears the choice; the other home follows in the background
    assert client.post("/api/services/exclusions", json={"poi_id": "n3", "short_id": a}).json() == {"updating": 1}
    assert _sql(db_url, "SELECT * FROM service_choices") == []
    client.post("/api/services/exclusions", json={"poi_id": "n1", "short_id": a})
    _wait(client)
    assert _used(db_url) == {a: "n2", b: "n2"}
    assert {i["poi_id"]: i["in_data"] for i in client.get("/api/services/exclusions").json()["items"]} == {"n1": True, "n3": True}
    assert all(r["s"] is not None for r in _sql(db_url, "SELECT total AS s FROM scores"))

    # an analysis stored with the old corrections is not current: Recompute counts it, a read computes it again
    _sql(db_url, "DELETE FROM service_exclusions WHERE poi_id = 'n1'")
    assert client.post("/api/scores/recompute", json={"dry": True, "scope": "all"}).json()["analyses"] == 2
    _sql(db_url, """INSERT INTO service_exclusions (poi_id, category, name, lat, lon) VALUES ('n1', 'grocery', 'Kiosk', 0, 0)""")

    assert client.delete("/api/services/exclusions/n1", params={"short_id": a}).json() == {"updating": 1}
    _wait(client)
    assert _used(db_url) == {a: "n1", b: "n1"}
    assert client.delete("/api/services/exclusions/n1").status_code == 404


def test_what_cannot_be_corrected(client, db_url, places):
    a, = _ingest(client, _card("f1", 2))
    assert client.post("/api/services/exclusions", json={"poi_id": "stop-1"}).status_code == 404
    assert client.put(f"/api/listings/{a}/services/bus", json={"poi_id": "n1"}).status_code == 422
    assert client.put(f"/api/listings/{a}/services/grocery", json={"poi_id": "n9"}).status_code == 422
    client.put(f"/api/listings/{a}/services/grocery", json={"poi_id": "n2"})
    assert _used(db_url) == {a: "n2"}
    client.delete(f"/api/listings/{a}/services/grocery")
    assert _used(db_url) == {a: "n1"}
