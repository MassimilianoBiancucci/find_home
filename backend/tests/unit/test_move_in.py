"""Move-in now or on a date (domain/move_in.py)."""
from __future__ import annotations

from datetime import date

from findhome.domain.move_in import is_now, move_in_date, says_now

TODAY = date(2026, 12, 30)


def test_the_words_that_mean_now():
    for raw in ("Nu", "NU", "Nu → Tillsvidare", "snarast", "Omgående", "Tillträde omgående eller enligt överenskommelse."):
        assert says_now({"move_in_raw": raw}), raw
    for raw in ("Numera", "enligt överenskommelse", "1 dec", "2027-01-01 → Tillsvidare", "", None):
        assert not says_now({"move_in_raw": raw}), raw
    assert not says_now(None)


def test_now_is_today_and_a_future_date_stays():
    assert move_in_date({"attributes": {"move_in_raw": "Nu"}}, TODAY) == TODAY
    assert move_in_date({"available_from": "2026-11-03"}, TODAY) == TODAY
    assert is_now({"available_from": TODAY}, TODAY)
    assert move_in_date({"available_from": "2027-02-01"}, TODAY) == date(2027, 2, 1)
    assert move_in_date({"available_from": None, "attributes": None}, TODAY) is None
