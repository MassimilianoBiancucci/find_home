"""Scoring v0: hard filters gate, then a weighted mean of preference groups (each 0..1).

Deterministic and fully driven by profile.yaml. A group that lacks the data it needs returns
None and is left out of the mean (its weight does not count), and the breakdown says why.
Tuning is the scoring-v1 backlog task.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Any

from findhome.config.loader import ConfigBundle
from findhome.domain.move_in import move_in_date


def _lin(value: float, good: float, bad: float) -> float:
    """1.0 at `good`, 0.0 at `bad`, linear in between, clamped."""
    if good == bad:
        return 1.0 if value <= good else 0.0
    return max(0.0, min(1.0, (bad - value) / (bad - good)))


def _as_date(v: Any) -> date | None:
    if v is None or isinstance(v, date):
        return v
    return date.fromisoformat(str(v))


def hard_filter_failures(hf: dict[str, Any], listing: dict[str, Any], area: dict[str, Any] | None = None,
                         reach: dict[str, list[tuple[float, bool]]] | None = None,
                         today: date | None = None) -> list[str]:
    """The hard filters the listing fails. `reach`: per point category, the reach's (minutes, exact) of its points
    (exact routes when computed, else the free estimate); a category without minutes is never rejected.
    The move-in window is judged on the first day you could move in: today for a home available now."""
    fails: list[str] = []
    rent, size, rooms = listing.get("rent_sek"), listing.get("size_m2"), listing.get("rooms_rok")
    if hf.get("max_rent_sek") and rent is not None and rent > hf["max_rent_sek"]:
        fails.append("max_rent_sek")
    if hf.get("max_price_sek") and listing.get("price_sek") and listing["price_sek"] > hf["max_price_sek"]:
        fails.append("max_price_sek")
    if hf.get("max_avgift_sek") and listing.get("avgift_sek") and listing["avgift_sek"] > hf["max_avgift_sek"]:
        fails.append("max_avgift_sek")
    if hf.get("min_size_m2") and size is not None and float(size) < hf["min_size_m2"]:
        fails.append("min_size_m2")
    if hf.get("min_rooms_rok") and rooms is not None and float(rooms) < hf["min_rooms_rok"]:
        bonus = 1 if (hf.get("accept_sovalkov") and listing.get("has_sovalkov")) else 0
        if float(rooms) + bonus < hf["min_rooms_rok"]:
            fails.append("min_rooms_rok")
    if listing.get("pet_status") in (hf.get("pet_status_exclude") or []):
        fails.append("pet_status_exclude")
    ct = listing.get("contract_type")
    if hf.get("contract_types") and ct and ct != "unknown" and ct not in hf["contract_types"]:
        fails.append("contract_types")
    area_text = (listing.get("area") or "").lower()
    if area is None:
        if hf.get("areas_include") and area_text and not any(a.lower() in area_text for a in hf["areas_include"]):
            fails.append("areas_include")
        if hf.get("areas_exclude") and area_text and any(a.lower() in area_text for a in hf["areas_exclude"]):
            fails.append("areas_exclude")
    elif area.get("score") == 0:
        fails.append("outside_search_area")
    avail = move_in_date(listing, today)
    if avail and hf.get("move_in_to") and avail > _as_date(hf["move_in_to"]):
        fails.append("move_in_to")
    slack = hf.get("move_in_from_slack_days")             # early is fine up to a point: then two rents for too long
    if avail and hf.get("move_in_from") and slack is not None \
            and avail < _as_date(hf["move_in_from"]) - timedelta(days=int(slack)):
        fails.append("move_in_from_slack")
    for cat, limit in (hf.get("max_commute_min_by_category") or {}).items():
        mins = (reach or {}).get(cat) or []
        if mins and min(m for m, _ in mins) > limit:      # every point of the category is farther than the limit
            exact = all(x for _, x in mins)
            fails.append(f"max_commute_min_by_category.{cat}" + ("" if exact else " (estimate)"))
    return fails


def reach_by_category(bundle: ConfigBundle, location: dict[str, Any] | None) -> dict[str, list[tuple[float, bool]]]:
    """The reach's minutes per point (location `reach_minutes`: {point_id: [minutes, source]}) grouped by the points'
    categories, each with whether it is exact (a ResRobot itinerary from the home) or an estimate."""
    from findhome.zone.house import EXACT

    cats = {pt.id: pt.category for pt in bundle.locations.points}
    out: dict[str, list[tuple[float, bool]]] = {}
    for pid, (m, src) in ((location or {}).get("reach_minutes") or {}).items():
        if m is not None and pid in cats:
            out.setdefault(cats[pid], []).append((float(m), src in EXACT))
    return out


def _cost(p, hf, L):
    rent, ideal, mx = L.get("rent_sek"), p.get("ideal_rent_sek"), hf.get("max_rent_sek")
    if rent is None or (ideal is None and mx is None):
        return None, "needs rent and ideal_rent_sek or max_rent_sek"
    ideal = ideal if ideal is not None else mx * 0.75
    mx = mx if mx is not None else ideal * 1.5
    return _lin(rent, ideal, mx), f"{rent} kr vs ideal {int(ideal)} / max {int(mx)}"


def _space(p, hf, L):
    """Size ramp (min_size_m2 → ideal_size_m2), blended with a rooms ramp (min_rooms_rok → ideal_rooms_rok, weight
    rooms_weight, 0.3) when ideal_rooms_rok is set and the rooms are known: a one-room flat of the same size scores
    lower than a two-room one."""
    size = L.get("size_m2")
    if size is None:
        return None, "size unknown"
    ideal = p.get("ideal_size_m2") or 55
    low = hf.get("min_size_m2") or ideal * 0.6
    size_s = _lin(-float(size), -ideal, -low)
    rooms, r_ideal = L.get("rooms_rok"), p.get("ideal_rooms_rok")
    if rooms is None or not r_ideal:
        return size_s, f"{size} m² vs ideal {ideal}"
    r_low = hf.get("min_rooms_rok") or 1
    rooms_s = 1.0 if r_ideal <= r_low else _lin(-float(rooms), -float(r_ideal), -float(r_low))
    w = float(p.get("rooms_weight", 0.3))
    return (1 - w) * size_s + w * rooms_s, f"{size} m² vs ideal {ideal} · {float(rooms):g} rok vs ideal {float(r_ideal):g}"


def _cats(p, hf, L):
    table = {"conflict": 0.4, **p.get("pet_status_score", {"yes": 1.0, "ask": 0.5, "unknown": 0.4})}
    s = float(table.get(L.get("pet_status") or "unknown", 0.0))
    if L.get("has_balcony"):
        s += p.get("balcony_bonus", 0)
    floor = L.get("floor")
    if floor is not None and (floor <= 1 or L.get("has_elevator")):
        s += p.get("low_floor_or_elevator_bonus", 0)
    return min(1.0, s), f"pets {L.get('pet_status')}"


def _building(p, hf, L):
    floor, lift = L.get("floor"), L.get("has_elevator")
    if floor is None and lift is None and L.get("has_balcony") is None:
        return None, "no building data"
    s = 0.7
    if floor is not None and floor >= p.get("elevator_needed_from_floor", 3) and lift is False:
        s -= 0.4
    if L.get("has_balcony"):
        s += 0.2
    if L.get("build_year") and L["build_year"] >= 2000:
        s += 0.1
    return max(0.0, min(1.0, s)), "floor/lift/balcony"


def _contract(p, hf, L):
    ct = L.get("contract_type")
    if not ct or ct == "unknown":
        return None, "contract type unknown"
    s = 0.6 + (p.get("first_hand_bonus", 0.3) if ct == "first_hand" else 0)
    months = L.get("max_duration_months")
    start, end = _as_date(L.get("contract_start")) or move_in_date(L), _as_date(L.get("contract_end"))
    if months is None and start and end:
        months = (end.year - start.year) * 12 + end.month - start.month
    if months is not None and months < p.get("min_contract_months", 12):
        s -= 0.4
    return max(0.0, min(1.0, s)), f"{ct}, {months or '?'} months"


def _area(area: dict[str, Any] | None):
    if area is None:
        return None, "no search area defined (Map → Area)"
    if area.get("unknown"):
        return None, "area_unknown: no coordinates"
    where = "inside" if area["inside"] else f"{area['distance_m']} m outside"
    return area["score"], f"{where} · best {area['best_piece'] or '-'}"


NEIGHBOURHOOD_DEFAULT = {"house_services": 0.5, "house_transport": 0.3, "zone_services": 0.2}


def _neighbourhood(p, location: dict[str, Any] | None):
    """The home's surroundings from its exact address (house analysis) and its zone's services index (0-100 each):
    house services, house transport and zone services, weighted by params; missing parts renormalise. The minutes to
    your points are in transport (reach)."""
    if not location or location.get("outside"):
        return None, _no_house(location, "neighbourhood"), None
    w = {**NEIGHBOURHOOD_DEFAULT, **{k: float(v) for k, v in (p or {}).items() if k in NEIGHBOURHOOD_DEFAULT}}
    parts = {"house_services": location.get("services"), "house_transport": location.get("transport"),
             "zone_services": location.get("zone_services")}
    labels = {"house_services": "home services", "house_transport": "home transport", "zone_services": "zone services"}
    have = [(v / 100, w[k]) for k, v in parts.items() if v is not None and w[k] > 0]
    total = sum(x for _, x in have)
    rows = [{"name": labels[k], "input": "no value" if v is None else f"{v:g} / 100",
             "score": None if v is None else round(v / 100, 3), "weight": w[k]} for k, v in parts.items()]
    if not total:
        return None, "house analysis without scores", rows
    why = ", ".join(f"{labels[k]} {v:g}" for k, v in parts.items() if v is not None)
    return sum(v * x for v, x in have) / total, why, rows


NO_HOUSE = "no house analysis yet (open the listing or run findhome listings location --all)"
OUTSIDE = "outside the analysed zones: not measured (left out of the mean)"


def _no_house(location: dict[str, Any] | None, what: str) -> str:
    if not location:
        return NO_HOUSE
    return OUTSIDE if location.get("outside") else f"house analysis without a {what} score"


def _transport(p, location: dict[str, Any] | None):
    """The home's transport score (0-100 → 0-1): access from the address blended with reach, the transit minutes to
    your points (zone.yaml house.reach). Estimated when any point's minutes come from the Connectivity matrix."""
    if not location or location.get("transport") is None:
        return None, _no_house(location, "transport"), None, None
    t, a, r = location["transport"], location.get("transport_access"), location.get("reach")
    est = bool(location.get("estimated"))
    rows = [{"name": "access", "input": "–" if a is None else f"{a:g} / 100", "score": None if a is None else round(a / 100, 3),
             "weight": location.get("reach_weight_access", 1.0)},
            {"name": "reach", "input": "no minutes" if r is None else f"{r:g} / 100{' (estimate)' if est else ''}",
             "score": None if r is None else round(r / 100, 3), "weight": location.get("reach_weight", 0.0)}]
    rows += [{"name": f"· {x['name']}", "input": x["input"], "score": x["score"], "weight": x["weight"], "sub": True}
             for x in location.get("reach_rows") or []]
    why = f"home {t:g} = access {'–' if a is None else f'{a:g}'} + reach {'–' if r is None else f'{r:g}'}{' · estimate' if est else ''}"
    return t / 100, why, rows, {"estimated": est}


def _services(p, location: dict[str, Any] | None):
    """The home's services score (0-100 → 0-1) from its exact address: walks to the nearest of each service set."""
    if not location or location.get("services") is None:
        return None, _no_house(location, "services"), None, None
    return location["services"] / 100, f"home {location['services']:g} / 100", None, None


def evaluate_area(bundle: ConfigBundle, listing: dict[str, Any]) -> dict[str, Any] | None:
    """None when no search area is defined; {'unknown': True} without coordinates; else the AreaResult dict."""
    from findhome.geo.area import area_eval, compiled_for

    area = compiled_for(bundle.raw.get("search_area"))
    if not area.defined:
        return None
    if listing.get("lat") is None or listing.get("lon") is None:
        return {"unknown": True}
    return area_eval(area, float(listing["lat"]), float(listing["lon"])).as_dict()


RETIRED = {"commute"}           # groups the app no longer scores (config warning: see config/loader.py)


def score_listing(bundle: ConfigBundle, listing: dict[str, Any],
                  location: dict[str, Any] | None = None) -> dict[str, Any]:
    """location: the house analysis' transport / services scores, the reach's minutes per point (`reach_minutes`) and
    `zone_services` (the zone's services index); None leaves those groups without data and the work limit unjudged."""
    kind = listing.get("listing_kind", "rent")
    prof = bundle.profile.kinds.get(kind)
    if prof is None or not prof.enabled:
        return {"total": None, "rejected_by": [f"kind_disabled.{kind}"], "breakdown": {}}
    hf = prof.hard_filters
    area = evaluate_area(bundle, listing)
    failures = hard_filter_failures(hf, listing, area, reach_by_category(bundle, location))
    groups = {
        "cost": lambda p: _cost(p, hf, listing),
        "space": lambda p: _space(p, hf, listing),
        "cat_suitability": lambda p: _cats(p, hf, listing),
        "building_comfort": lambda p: _building(p, hf, listing),
        "contract_availability": lambda p: _contract(p, hf, listing),
        "area": lambda p: _area(area),
        "neighbourhood": lambda p: _neighbourhood(p, location),
        "transport": lambda p: _transport(p, location),
        "services": lambda p: _services(p, location),
    }
    on = {n for n, g in prof.preferences.items() if g.enabled}
    # no double counting: the transport and services groups hold what neighbourhood blends
    if on & {"transport", "services"}:
        groups["neighbourhood"] = lambda p: (None, "replaced by the transport and services groups")
    breakdown: dict[str, Any] = {}
    num = den = 0.0
    for name, pref in prof.preferences.items():
        if not pref.enabled or name in RETIRED:
            continue
        fn = groups.get(name)
        if fn is None:
            breakdown[name] = {"score": None, "weight": pref.weight, "why": "no scorer yet"}
            continue
        s, why, *extra = fn(pref.params)
        breakdown[name] = {"score": None if s is None else round(s, 3), "weight": pref.weight, "why": why}
        if extra and extra[0]:
            breakdown[name]["detail"] = {"label": "Part", "rows": extra[0], "total": None if s is None else round(s, 3)}
        if len(extra) > 1 and extra[1] and extra[1].get("estimated") and s is not None:
            breakdown[name]["estimated"] = True                 # part of the value is an approximation
        if name == "area" and area and not area.get("unknown"):
            breakdown[name]["detail"] = area
        if s is not None:
            num, den = num + pref.weight * s, den + pref.weight
    total = None if failures or den == 0 else round(num / den, 4)
    return {"total": total, "rejected_by": failures, "breakdown": breakdown}
