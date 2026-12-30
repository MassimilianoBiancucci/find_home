"""When you can move in: a date, or now. Computed on the day it is asked, never stored, so "now" does not age.

A home is available now when the ad's own words say so (`attributes.move_in_raw`: "Nu", "snarast", "omgående") or
when its start date has passed: the sites show both as "Nu". The words win over a stored date, which may be older.
"""
from __future__ import annotations

import re
from datetime import date
from typing import Any

_WORDS = r"^\s*(tilltr[äa]de\s+)?(nu|snarast|omgående|direkt|now|immediately|asap)"
NOW = re.compile(_WORDS + r"\b", re.IGNORECASE)
# the same words in SQL (Postgres writes the word end as \y), on a listings row `l`
SAYS_NOW_SQL = f"coalesce(l.attributes->>'move_in_raw' ~* '{_WORDS}\\y', false)"


def as_date(v: Any) -> date | None:
    return v if v is None or isinstance(v, date) else date.fromisoformat(str(v)[:10])


def says_now(attributes: dict[str, Any] | None) -> bool:
    """The ad's own words say you can move in now."""
    return bool(NOW.search(str((attributes or {}).get("move_in_raw") or "")))


def is_now(L: dict[str, Any], today: date | None = None) -> bool:
    """Available now: the ad says so, or its start date is today or has passed."""
    d = as_date(L.get("available_from"))
    return says_now(L.get("attributes")) or (d is not None and d <= (today or date.today()))


def move_in_date(L: dict[str, Any], today: date | None = None) -> date | None:
    """The first day you could move in: today when the home is available now, else the ad's date (None: unknown)."""
    today = today or date.today()
    return today if is_now(L, today) else as_date(L.get("available_from"))
