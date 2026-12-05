"""Suspected duplicates: other listings that may be the same home, found on another site.

Ingest merges listings only when their dedupe key matches exactly (`normalize.dedupe_key`). Qasa (and the Blocket
Bostad ads it carries) hides the house number, so the same flat on Samtrygg or HomeQ gets a different key and a
second listing. This module only *suspects*: it compares two listings and says why they may be the same home; it never
merges. Two signals:

- **link**: one listing's description holds the other's ad id or link (a landlord's Samtrygg link in a Qasa ad);
- **fields**: found on different sites, same street (same number when both give one), size within 1 m², rent within
  3 %, the same rooms and floor when both are known, and at most 300 m apart when both have coordinates.
"""
from __future__ import annotations

import math
import re
from dataclasses import dataclass, field
from typing import Any

MAX_SIZE_DIFF_M2 = 1.0
MAX_MONEY_DIFF = 0.03            # relative
MAX_DISTANCE_M = 300.0
MIN_ID_LEN = 6                   # shorter ids match too much text by chance

_ADDR = re.compile(r"^(.*?)(?:\s+(\d+[a-z]?))?$")
_URL = re.compile(r"https?://\S+")
_TOKEN = re.compile(r"[a-z0-9]+")


def split_street(address_norm: str | None) -> tuple[str | None, str | None]:
    """'albygatan 121' → ('albygatan', '121'); 'albygatan' → ('albygatan', None)."""
    if not address_norm or not address_norm.strip():
        return None, None
    m = _ADDR.match(address_norm.strip())
    street = (m.group(1) if m else address_norm).strip()
    return (street or None), (m.group(2) if m else None)


def link_tokens(text: str | None) -> set[str]:
    """The ids a description's links carry: every path segment and query value of a URL, split on punctuation,
    with a digit or at least 10 characters (ad ids, not words such as 'stockholm')."""
    out: set[str] = set()
    for url in _URL.findall((text or "").lower()):
        for tok in _TOKEN.findall(url):
            if len(tok) >= MIN_ID_LEN and (any(c.isdigit() for c in tok) or len(tok) >= 10):
                out.add(tok)
    return out


def distance_m(a: dict, b: dict) -> float | None:
    if None in (a.get("lat"), a.get("lon"), b.get("lat"), b.get("lon")):
        return None
    la1, lo1, la2, lo2 = (math.radians(float(v)) for v in (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6_371_000 * math.asin(math.sqrt(h))


def _money(r: dict) -> float | None:
    v = r.get("rent_sek") if r.get("listing_kind", "rent") == "rent" else r.get("price_sek")
    return float(v) if v else None


def _num(v: Any) -> float | None:
    return float(v) if v is not None else None


def _kr(v: float) -> str:
    return f"{round(v):,}".replace(",", " ") + " kr"


@dataclass
class Suspect:
    listing: dict
    signal: str                  # "link" | "fields"
    reasons: list[str] = field(default_factory=list)
    distance_m: float | None = None


def links_between(a: dict, a_ids: set[str], b: dict, b_ids: set[str]) -> list[str]:
    """Reasons for a link signal: an id of one listing's sources found in the other's description links."""
    out = []
    if {i.lower() for i in b_ids if len(i) >= MIN_ID_LEN} & link_tokens(a.get("description_excerpt")):
        out.append("this ad's text links to it")
    if {i.lower() for i in a_ids if len(i) >= MIN_ID_LEN} & link_tokens(b.get("description_excerpt")):
        out.append("its ad text links to this one")
    return out


def compare(a: dict, a_sites: set[str], a_ids: set[str], b: dict, b_sites: set[str], b_ids: set[str]) -> Suspect | None:
    """Whether `b` may be the same home as `a`; None when nothing points to it."""
    if a.get("id") == b.get("id") or a.get("listing_kind") != b.get("listing_kind"):
        return None
    dist = distance_m(a, b)
    links = links_between(a, a_ids, b, b_ids)
    if links:
        facts = [f"{_num(b['size_m2']):g} m²" if b.get("size_m2") else None, _kr(_money(b)) if _money(b) else None,
                 f"{round(dist)} m apart" if dist is not None else None]
        return Suspect(b, "link", links + [f for f in facts if f], dist)
    if a_sites & b_sites:
        return None                                    # one site lists different flats of a building under their own ids
    sa, na = split_street(a.get("address_norm"))
    sb, nb = split_street(b.get("address_norm"))
    if not sa or sa != sb or (na and nb and na != nb):
        return None
    za, zb = _num(a.get("size_m2")), _num(b.get("size_m2"))
    ma, mb = _money(a), _money(b)
    if za is None or zb is None or abs(za - zb) > MAX_SIZE_DIFF_M2:
        return None
    if ma is None or mb is None or abs(ma - mb) > MAX_MONEY_DIFF * max(ma, mb):
        return None
    for k in ("rooms_rok", "floor"):
        if a.get(k) is not None and b.get(k) is not None and _num(a[k]) != _num(b[k]):
            return None
    if dist is not None and dist > MAX_DISTANCE_M:
        return None
    reasons = [f"same street{' and number' if na and nb else ''}" + ("" if na and nb else " (one ad gives no number)"),
               f"{zb:g} m²" + ("" if za == zb else f" (this one {za:g})"),
               _kr(mb) + ("" if ma == mb else f" (this one {_kr(ma)})")]
    if a.get("floor") is not None and b.get("floor") is not None:
        reasons.append(f"floor {b['floor']}")
    if a.get("available_from") and a.get("available_from") == b.get("available_from"):
        reasons.append("same move-in date")
    if dist is not None:
        reasons.append(f"{round(dist)} m apart")
    return Suspect(b, "fields", reasons, dist)


def rank(suspects: list[Suspect]) -> list[Suspect]:
    """Link signals first, then the nearest."""
    return sorted(suspects, key=lambda s: (s.signal != "link", s.distance_m if s.distance_m is not None else 1e9))
