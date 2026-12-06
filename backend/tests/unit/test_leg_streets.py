"""A bus leg whose saved track cannot be followed goes along the streets from stop to stop."""
from __future__ import annotations

import findhome.zone.house as house
from findhome.domain.probe import _streets_through

STOPS = [(18.00, 59.30), (18.01, 59.30), (18.02, 59.30), (18.03, 59.30)]


def test_the_streets_join_the_stops_in_order_and_a_gap_without_streets_stays_straight(monkeypatch):
    def street(_b, _z, a, b):              # a fictional network: no street between the 2nd and 3rd stop
        return None if a == STOPS[1] else [list(a), [round((a[0] + b[0]) / 2, 4), 59.301], list(b)]
    monkeypatch.setattr(house, "street_path", street)
    path = _streets_through(None, None, STOPS)
    assert path[0] == list(STOPS[0]) and path[-1] == list(STOPS[-1])
    assert len(path) == 6 and [18.015, 59.301] not in path              # the 2nd gap straight, the others bent
    assert [18.005, 59.301] in path and [18.025, 59.301] in path


def test_no_street_path_when_fewer_than_half_the_gaps_follow_streets(monkeypatch):
    monkeypatch.setattr(house, "street_path", lambda _b, _z, a, b: [list(a), list(b)] if a == STOPS[0] else None)
    assert _streets_through(None, None, STOPS) is None
