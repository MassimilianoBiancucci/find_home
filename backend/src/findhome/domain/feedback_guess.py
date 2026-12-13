"""A guess of your feedback on a home, from the homes you already judged (weighted nearest neighbours).

Lightweight on purpose: no model to train, a few dozen labelled homes compared at request time. A home is labelled
by your latest explicit feedback (like / dislike) or, without one, by its status (rejected = dislike; shortlisted and
the later steps = like). Similarity uses the score groups, rent, size, rooms, build year, balcony, lift, furnishing
and the distance between the homes. The tags come only from explicit feedback, and never a tag the home's own facts decide
(tags.yaml auto_tags: a known fact ticks its tag or rules it out, see `decided()`). Nothing is saved: the listing page
prefills the Feedback card with the guess, and only Save stores it.
"""
from __future__ import annotations

import math
from collections import defaultdict
from typing import Any

from findhome.domain.building import building_age

LIKE_STATUSES = frozenset({"shortlisted", "contacted", "viewing", "on_hold", "applied", "bidding"})
DISLIKE_STATUSES = frozenset({"rejected"})
MIN_EXAMPLES = 3
SIGMA = 0.25            # similarity = exp(-(distance / SIGMA)²): 1 for an identical home, 0.37 at distance 0.25
GEO_KM = 8.0            # 8 km apart counts as fully different on the geo feature
TAG_MIN_P = 0.5
PRIOR_WEIGHT = 1.0


def label(status: str | None, polarity: str | None) -> str | None:
    """like / dislike from the latest explicit feedback, else (none, or neutral) from the status; else None."""
    if polarity in ("like", "dislike"):
        return polarity
    if status in LIKE_STATUSES:
        return "like"
    if status in DISLIKE_STATUSES:
        return "dislike"
    return None


def _yn(v: Any) -> float | None:
    return None if v is None else 1.0 if v else 0.0


def features(row: dict) -> dict[str, float]:
    """The comparable numbers of a home, each in 0..1 (missing ones are left out)."""
    f: dict[str, float] = {}
    for g, part in (row.get("breakdown") or {}).items():
        if isinstance(part, dict) and part.get("score") is not None:
            f[f"g_{g}"] = float(part["score"])
    if row.get("total") is not None:
        f["total"] = float(row["total"])
    for k, cap in (("rent_sek", 25000.0), ("size_m2", 100.0), ("rooms_rok", 5.0)):
        if row.get(k):
            f[k] = min(float(row[k]) / cap, 1.0)
    if row.get("build_year"):                         # 1900 → 0, 2025 → 1
        f["build_year"] = min(max((float(row["build_year"]) - 1900.0) / 125.0, 0.0), 1.0)
    for k in ("has_balcony", "has_elevator", "furnished"):
        v = _yn(row.get(k))
        if v is not None:
            f[k] = v
    return {k: v for k, v in f.items() if v is not None}


def _km(a: dict, b: dict) -> float | None:
    if None in (a.get("lat"), a.get("lon"), b.get("lat"), b.get("lon")):
        return None
    la1, lo1, la2, lo2 = (math.radians(float(v)) for v in (a["lat"], a["lon"], b["lat"], b["lon"]))
    h = math.sin((la2 - la1) / 2) ** 2 + math.cos(la1) * math.cos(la2) * math.sin((lo2 - lo1) / 2) ** 2
    return 2 * 6371 * math.asin(math.sqrt(h))


def similarity(a: dict, fa: dict[str, float], b: dict, fb: dict[str, float]) -> float:
    diffs = [(fa[k] - fb[k]) ** 2 for k in fa.keys() & fb.keys()]
    km = _km(a, b)
    if km is not None:
        diffs.append(min(km / GEO_KM, 1.0) ** 2)
    if not diffs:
        return 0.0
    return math.exp(-(math.sqrt(sum(diffs) / len(diffs)) / SIGMA) ** 2)


def guess(target: dict, examples: list[dict], decided_tags: dict[str, bool] | None = None,
          all_tags: bool = False) -> dict | None:
    """`examples`: labelled homes (`label`, `tags` from explicit feedback or [], plus the feature columns).
    `decided_tags`: the tags this home's facts decide (`decided()`); the guess never offers them.
    `all_tags`: also `tag_p`, the chance of every open tag the similar homes carry (the Feedback card orders its
    chips by it). None when there are fewer than MIN_EXAMPLES."""
    decided_tags = decided_tags or {}
    ex = [e for e in examples if e.get("label") in ("like", "dislike") and e.get("id") != target.get("id")]
    if len(ex) < MIN_EXAMPLES:
        return None
    ft = features(target)
    scored = [(similarity(target, ft, e, e.get("features") or features(e)), e) for e in ex]
    prior = sum(e["label"] == "like" for e in ex) / len(ex)
    w_all = sum(w for w, _ in scored)
    w_like = sum(w for w, e in scored if e["label"] == "like")
    p_like = (w_like + PRIOR_WEIGHT * prior) / (w_all + PRIOR_WEIGHT)
    polarity = "like" if p_like >= 0.5 else "dislike"

    tag_w: dict[str, float] = defaultdict(float)
    w_tagged = 0.0
    for w, e in scored:
        if e.get("explicit"):
            w_tagged += w
            for t in set(e.get("tags") or []):
                tag_w[t] += w
    tags = sorted(({"key": t, "p": round(v / w_tagged, 2)} for t, v in tag_w.items()
                   if w_tagged > 0 and v / w_tagged >= TAG_MIN_P and t not in decided_tags), key=lambda x: -x["p"])[:4]
    near = sorted(scored, key=lambda x: -x[0])[:3]
    out = {"polarity": polarity, "p_like": round(p_like, 2), "n": len(ex), "weight": round(w_all, 2),
           "tags": tags,
           "neighbours": [{"short_id": e["short_id"], "label": e["label"], "similarity": round(w, 2)} for w, e in near]}
    if all_tags:
        out["tag_p"] = {t: round(v / w_tagged, 3) for t, v in tag_w.items() if w_tagged > 0 and t not in decided_tags}
    return out


# ── tags the listing's facts decide (tags.yaml auto_tags) ─────────────
AUTO_FIELDS = frozenset({"has_balcony", "has_elevator", "has_sovalkov", "furnished", "pet_status", "contract_type",
                         "max_duration_months", "rooms_rok", "size_m2", "rent_sek", "floor", "origin_site", "area",
                         "building_age"})
AUTO_TESTS = ("equals", "one_of", "below", "at_least")
# values that say the fact is not known (pet_status): a rule reading one neither ticks nor rules out its tag
NOT_KNOWN = frozenset({"unknown", "ask", "conflict"})


def _rule_value(rule: dict, listing: dict, score: dict | None) -> Any:
    if rule.get("field") == "building_age":           # computed from build_year (domain/building.py)
        return building_age(listing.get("build_year"))
    if "field" in rule:
        v = listing.get(rule["field"])
        return None if isinstance(v, str) and v in NOT_KNOWN else v
    s = score or {}
    if rule["score"] == "total":
        return s.get("total")
    part = (s.get("breakdown") or {}).get(rule["score"])
    return part.get("score") if isinstance(part, dict) else None


def _holds(rule: dict, v: Any) -> bool:
    return bool(("equals" in rule and v == rule["equals"]) or ("one_of" in rule and v in rule["one_of"])
                or ("below" in rule and float(v) < rule["below"]) or ("at_least" in rule and float(v) >= rule["at_least"]))


def decided(rules: list[dict], listing: dict, score: dict | None) -> dict[str, bool]:
    """The tags this listing's known facts decide: True = ticked, False = ruled out; a tag left out is open.

    All the rules of a tag must hold: one that fails on a known value rules the tag out. Otherwise a rule that holds
    ticks it, unless it says `tick: false` (it only rules the tag out). A missing or not known value decides nothing."""
    out: dict[str, bool] = {}
    for r in rules:
        v = _rule_value(r, listing, score)
        if v is None or out.get(r["tag"]) is False:
            continue
        if not _holds(r, v):
            out[r["tag"]] = False
        elif r.get("tick", True):
            out[r["tag"]] = True
    return out


def auto_tags(rules: list[dict], listing: dict, score: dict | None) -> list[str]:
    """The tags the listing's facts tick (`decided()`), in the order of the rules."""
    return [t for t, on in decided(rules, listing, score).items() if on]
