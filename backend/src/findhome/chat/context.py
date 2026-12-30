"""The context pack: everything the app knows about one listing, as the Chat page's prompt block.

Not the agent digest (digest/listing.py, ~150 tokens, description cut to 280 characters): ambiguities hide in the full
text and in `attributes`, so the pack carries the full description and the fixed attribute keys. It also carries
**settled facts**, the ones the app is sure of (the pet status by its precedence, a fixed end date, utilities the ad
says are included), so the model never asks about them again. Guide: guide/architecture/chat.md#context-pack.
"""
from __future__ import annotations

import hashlib
import json
import re
from dataclasses import asdict, dataclass, field
from datetime import date, datetime
from typing import Any

from findhome.db import repo as db_repo
from findhome.domain.move_in import is_now

FACTS = (  # (label, column)
    ("kind", "listing_kind"), ("rooms (rok)", "rooms_rok"), ("size m²", "size_m2"), ("rent kr/month", "rent_sek"),
    ("deposit kr", "deposit_sek"), ("price kr", "price_sek"), ("avgift kr/month", "avgift_sek"),
    ("floor", "floor"), ("lift", "has_elevator"), ("balcony", "has_balcony"), ("sleeping alcove", "has_sovalkov"),
    ("furnished", "furnished"), ("build year", "build_year"), ("contract type", "contract_type"),
    ("contract start", "contract_start"), ("contract end", "contract_end"),
    ("max duration months", "max_duration_months"), ("available from", "available_from"), ("area", "area"),
    ("address", "address_raw"),
)
# the fixed keys (domain/attributes.py) and the site keys that carry a fact a landlord could be asked about
ATTRIBUTE_KEYS = ("contract_terms", "requirements", "amenities", "utilities", "move_in_raw", "price", "ranges", "units",
                  "smokingAllowed", "householdSize", "period_raw", "furnishing_raw", "apply_by", "queue_hint",
                  "open_ended", "corporateHome", "studentHome", "seniorHome", "tenantBaseFee", "housing_type",
                  "price_note", "landlord_professional")
DESCRIPTION_MAX = 10_000
SECTION_ORDER = ("Facts", "Settled", "Description", "Attributes", "Pets", "Ad status", "Issues", "Site")

_SV = {"och", "att", "det", "som", "är", "på", "för", "med", "har", "till", "av", "om", "en", "ett", "i", "lägenheten",
       "hyra", "ingår", "finns", "vi", "du", "ni", "kan", "inte", "eller", "från", "också", "bostaden", "rum", "kök"}
_EN = {"the", "and", "is", "to", "of", "in", "for", "with", "apartment", "rent", "included", "available", "you", "we",
       "are", "this", "be", "on", "it", "from", "or", "not", "can", "flat", "room", "kitchen", "per", "month"}
_INCLUDED = re.compile(r"\bingår\b|\bingar\b|\binkl(?:\.|usive)?\b|\bincluded\b", re.IGNORECASE)


@dataclass
class ContextPack:
    short_id: str
    listing_id: str
    facts: dict[str, Any]
    title: str
    description: str
    attributes: dict[str, Any]
    pets: dict[str, Any]
    ad_status: list[dict[str, Any]]
    issues: list[dict[str, str]]
    score: dict[str, Any] | None
    sources: list[dict[str, Any]]
    origin_site: str | None
    language: str                                   # sv | en | mixed | other
    settled: list[dict[str, str]] = field(default_factory=list)   # {fact, source, quote}
    details_checked_at: str | None = None

    def as_dict(self) -> dict[str, Any]:
        return _jsonable(asdict(self))


def _jsonable(v: Any) -> Any:
    if isinstance(v, dict):
        return {str(k): _jsonable(x) for k, x in v.items()}
    if isinstance(v, (list, tuple)):
        return [_jsonable(x) for x in v]
    if isinstance(v, datetime):
        return v.date().isoformat()
    if isinstance(v, date):
        return v.isoformat()
    if hasattr(v, "is_finite"):                     # Decimal
        return float(v)
    return v


def detect_language(text: str) -> str:
    """sv, en, mixed (both clearly present, e.g. "for English scroll down") or other, by a stop-word count."""
    words = re.findall(r"[a-zåäöé]+", (text or "").lower())
    sv = sum(w in _SV for w in words)
    en = sum(w in _EN for w in words)
    if max(sv, en) < 3:
        return "other"
    if min(sv, en) >= 8 and min(sv, en) >= 0.25 * max(sv, en):
        return "mixed"
    return "sv" if sv >= en else "en"


def settled_facts(L: dict[str, Any]) -> list[dict[str, str]]:
    """Lines the prompt gives as answered: data the model must not ask about again (it may still flag a
    contradiction with the ad's text)."""
    out: list[dict[str, str]] = []
    attrs = L.get("attributes") or {}
    pet, src, ev = L.get("pet_status"), L.get("pet_source") or "unknown source", L.get("pet_evidence") or ""
    if pet == "yes":
        out.append({"fact": "pets are allowed", "source": f"pet status ({src})", "quote": ev[:240]})
    elif pet == "no":
        out.append({"fact": "pets are refused: a red flag for a tenant with pets", "source": f"pet status ({src})",
                    "quote": ev[:240]})
    if L.get("contract_end"):
        out.append({"fact": f"fixed term until {_jsonable(L['contract_end'])}", "source": "contract end field",
                    "quote": ""})
    if L.get("contract_type") in ("first_hand", "second_hand", "sublet"):
        out.append({"fact": f"contract type: {L['contract_type'].replace('_', '-')}", "source": "contract type field",
                    "quote": ""})
    for u in attrs.get("utilities") or []:
        if _INCLUDED.search(str(u)):
            out.append({"fact": f"included in the rent: {u}", "source": "attributes.utilities", "quote": str(u)})
    if is_now(L):
        out.append({"fact": "available now", "source": "available from field",
                    "quote": str(attrs.get("move_in_raw") or "")})
    elif L.get("available_from"):
        out.append({"fact": f"available from {_jsonable(L['available_from'])}", "source": "available from field",
                    "quote": str(attrs.get("move_in_raw") or "")})
    return out


def pack_from_rows(L: dict[str, Any], *, sources: list[dict], issues: list[dict], score: dict | None) -> ContextPack:
    """The pack from plain rows (no database), so tests can build one from fictional dicts."""
    attrs = L.get("attributes") or {}
    facts = {label: L.get(col) for label, col in FACTS if L.get(col) not in (None, "", "unknown")}
    if is_now(L):
        facts["available from"] = "now"
    description = (L.get("description_excerpt") or "")[:DESCRIPTION_MAX]
    return ContextPack(
        short_id=L["short_id"], listing_id=str(L["id"]), facts=_jsonable(facts), title=L.get("title") or "",
        description=description,
        attributes=_jsonable({k: attrs[k] for k in ATTRIBUTE_KEYS if attrs.get(k) not in (None, "", [], {})}),
        pets=_jsonable({"status": L.get("pet_status"), "source": L.get("pet_source"),
                        "evidence": L.get("pet_evidence"), "checked": L.get("pet_checked_at")}),
        ad_status=_jsonable([{"site": s["site_slug"], "status": s.get("ad_status"), "checked": s.get("status_checked_at"),
                              "url": s.get("url")} for s in sources]),
        issues=[{k: i.get(k, "") for k in ("code", "label", "cls", "hint", "detail")} for i in issues],
        score=_jsonable({"total": score.get("total"), "rejected_by": score.get("rejected_by")}) if score else None,
        sources=_jsonable([{"site": s["site_slug"], "url": s.get("url")} for s in sources]),
        origin_site=L.get("origin_site") or (sources[0]["site_slug"] if sources else None),
        language=detect_language(f"{L.get('title') or ''}\n{description}"),
        settled=settled_facts(L), details_checked_at=attrs.get("details_checked_at"),
    )


async def build_pack(conn, bundle, short_id: str) -> ContextPack:
    from findhome.domain.issues import listing_issues

    L = await db_repo.get_listing(conn, short_id)
    sources = await db_repo.listing_sources(conn, L["id"])
    score = await (await conn.execute("SELECT total, rejected_by FROM scores WHERE listing_id = %s AND config_hash = %s",
                                      (L["id"], bundle.config_hash))).fetchone()
    tr = await (await conn.execute(f"SELECT {db_repo.LAST_READ_TRANSLATED_SQL} AS t FROM listings l WHERE l.id = %s",
                                   (L["id"],))).fetchone()
    issues = [i.as_dict() for i in listing_issues({**L, "last_read_translated": tr["t"]})]
    return pack_from_rows(L, sources=sources, issues=issues, score=score)


def _kv(d: dict[str, Any]) -> str:
    return "\n".join(f"- {k}: {json.dumps(v, ensure_ascii=False) if isinstance(v, (dict, list)) else v}"
                     for k, v in d.items()) or "- (none)"


def render_parts(p: ContextPack) -> dict[str, str]:
    """The pack's sections as text, in a fixed order, so the same listing gives the same prompt prefix."""
    pets = p.pets
    return {
        "Facts": f"- listing: {p.short_id}\n- title: {p.title}\n" + _kv(p.facts),
        "Settled": "\n".join(f"- {s['fact']} (from {s['source']}" + (f': "{s["quote"]}"' if s["quote"] else "") + ")"
                             for s in p.settled) or "- (none)",
        "Description": f"(language: {p.language})\n{p.description or '(no description stored)'}",
        "Attributes": _kv(p.attributes),
        "Pets": f"- status: {pets.get('status')} (source: {pets.get('source') or 'none'})"
                + (f"\n- evidence: {pets['evidence']}" if pets.get("evidence") else ""),
        "Ad status": "\n".join(f"- {a['site']}: {a['status'] or 'unknown'}" + (f" (checked {a['checked']})" if a["checked"] else "")
                               for a in p.ad_status) or "- (no source)",
        "Issues": "\n".join(f"- {i['code']} ({i['cls']}): {i['label']}" + (f" — {i['detail']}" if i.get("detail") else "")
                            for i in p.issues) or "- (none)",
        "Site": f"- origin site: {p.origin_site or 'unknown'}\n" + "\n".join(f"- {s['site']}: {s['url']}" for s in p.sources),
    }


def render_pack(p: ContextPack) -> str:
    parts = render_parts(p)
    return "\n\n".join(f"## {name}\n{parts[name]}" for name in SECTION_ORDER)


def text_hash(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()[:16]
