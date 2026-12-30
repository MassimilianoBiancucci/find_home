"""Later departures of a computed route: one ResRobot call after the last one kept, appended to the cached route
without changing the departure the scores use (fictional home and point; ResRobot is faked)."""
from __future__ import annotations

from datetime import datetime

import pytest
from test_refresh import _card, _ingest

from findhome.domain import probe as pr


def _dep(depart: str, arrive: str, line: str = "1") -> dict:
    return {"minutes": 20.0, "depart": depart, "arrive": arrive, "transfers": 0,
            "legs": [{"mode": "bus", "line": line, "from": {}, "to": {}, "path": []}]}


class FakeResRobot:
    def __init__(self, answers):
        self.answers, self.asked = list(answers), []

    async def itinerary(self, _a, _b, when, when_is):
        self.asked.append((when.strftime("%H:%M"), when_is))
        opts = self.answers.pop(0)
        return {**opts[0], "options": opts, "chosen": 0, "departures": len(opts)} if opts else None


@pytest.fixture
def home(client, monkeypatch):
    from findhome.api.routers import house
    from findhome.api.state import registry

    async def payload(_conn, _b, _L):
        return {"walks": {}, "set_labels": {}, "zone": {"id": "z-fict"}}

    async def scores(*_a, **_k):
        return {}
    monkeypatch.setattr(house, "house_payload", payload)
    monkeypatch.setattr(house, "house_scores_for", scores)
    monkeypatch.setattr(pr, "dress_legs", lambda legs, bundle: None)
    sid, = _ingest(client, _card("f1", 2))

    def with_answers(*answers):
        rr = FakeResRobot(answers)
        monkeypatch.setattr(type(registry()), "resrobot", rr)
        return rr
    return sid, with_answers


def test_later_departures_join_the_cached_route(client, home):
    sid, resrobot = home
    n = client.post(f"/api/listings/{sid}/transit", params={"dry": True, "which": "points"}).json()["destinations"]
    first = [_dep("07:50", "08:10"), _dep("08:05", "08:25")]
    rr = resrobot(*[first] * n, [_dep("08:05", "08:25"), _dep("08:20", "08:40"), _dep("08:35", "08:55")], [])
    trip = client.post(f"/api/listings/{sid}/transit", params={"which": "points"}).json()["trips"][0]

    r = client.post(f"/api/listings/{sid}/transit/later", params={"trip": trip["point_id"]}).json()
    assert rr.asked[-1] == ("08:06", "depart_at") and len(rr.asked) == n + 1          # one call, after the last one
    assert r["added"] == 2 and [o["depart"] for o in r["options"]] == ["07:50", "08:05", "08:20", "08:35"]
    assert r["chosen"] == trip["chosen"]
    again = client.post(f"/api/listings/{sid}/transit", params={"which": "points"}).json()["trips"][0]
    assert again["departures"] == 4 and again["minutes"] == trip["minutes"] and len(rr.asked) == n + 1    # kept, free

    none = client.post(f"/api/listings/{sid}/transit/later", params={"trip": trip["point_id"]}).json()
    assert none["added"] == 0 and rr.asked[-1][0] == "08:36" and len(none["options"]) == 4


def test_only_a_computed_route_can_be_extended(client, home):
    sid, resrobot = home
    rr = resrobot()
    assert client.post(f"/api/listings/{sid}/transit/later", params={"trip": "nowhere"}).status_code == 404
    from findhome.api.state import bundle

    points = [p.id for p in bundle().locations.points if p.enabled and p.trips]
    codes = {client.post(f"/api/listings/{sid}/transit/later", params={"trip": p}).status_code for p in points}
    assert 409 in codes and codes <= {404, 409}                       # 404: a point without coordinates
    assert rr.asked == []


def test_last_departure_crosses_midnight():
    slot = datetime(2027, 1, 13, 23, 30)
    assert pr.last_departure([_dep("23:20", "23:40"), _dep("23:50", "00:10"), _dep("00:15", "00:35")], slot) == datetime(2027, 1, 14, 0, 15)
    assert pr.last_departure([_dep("00:05", "00:25")], slot) == datetime(2027, 1, 14, 0, 5)
    assert pr.last_departure([{"depart": None}], slot) is None
