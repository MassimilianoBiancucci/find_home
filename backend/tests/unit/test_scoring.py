import datetime as dt

from findhome.config.loader import load_all
from findhome.domain.scoring import hard_filter_failures, score_listing


def bundle(tmp_repo):
    return load_all(tmp_repo / "config", tmp_repo / "sites")


def test_pet_no_is_hard_excluded(tmp_repo):
    b = bundle(tmp_repo)
    res = score_listing(b, {"listing_kind": "rent", "pet_status": "no", "rent_sek": 10000})
    assert res["total"] is None and "pet_status_exclude" in res["rejected_by"]


def test_score_is_weighted_mean_of_available_groups(tmp_repo):
    b = bundle(tmp_repo)
    L = {"listing_kind": "rent", "pet_status": "yes", "has_balcony": True, "floor": 2, "has_elevator": True,
         "size_m2": 60, "rooms_rok": 2, "contract_type": "first_hand", "rent_sek": 15000}
    res = score_listing(b, L)
    assert 0 <= res["total"] <= 1
    assert res["breakdown"]["cost"]["score"] is None          # max/ideal rent not set yet (TODO(user))
    assert res["breakdown"]["cat_suitability"]["score"] == 1.0
    assert res["breakdown"]["transport"]["score"] is None      # no house analysis given: left out of the mean
    assert res["breakdown"]["services"]["score"] is None


def test_rooms_and_sovalkov_rule():
    hf = {"min_rooms_rok": 2, "accept_sovalkov": False}
    L = {"rooms_rok": 1, "has_sovalkov": True}
    assert "min_rooms_rok" in hard_filter_failures(hf, L)
    assert hard_filter_failures({**hf, "accept_sovalkov": True}, L) == []


def test_max_commute_by_category_reads_the_reach():
    hf = {"max_commute_min_by_category": {"work": 60}}
    assert hard_filter_failures(hf, {}, None, {"work": [(70.0, False)]}) == ["max_commute_min_by_category.work (estimate)"]
    assert hard_filter_failures(hf, {}, None, {"work": [(50.0, True)]}) == []
    assert hard_filter_failures(hf, {}, None, {"work": [(70.0, True)]}) == ["max_commute_min_by_category.work"]
    assert hard_filter_failures(hf, {}, None, {"work": [(70.0, True), (45.0, False)]}) == []   # one point within
    assert hard_filter_failures(hf, {}) == []                                       # no minutes: not judged


def test_the_work_limit_uses_the_listings_reach_never_the_commute_table(tmp_repo):
    b = bundle(tmp_repo)
    b.profile.kinds["rent"].hard_filters["max_commute_min_by_category"] = {"work": 60}
    L = {"listing_kind": "rent", "pet_status": "yes"}
    far = {"services": 70, "transport": 40.0, "reach": 20, "reach_minutes": {"work-main": [70.0, "stations"]}}
    assert score_listing(b, L, far)["rejected_by"] == ["max_commute_min_by_category.work (estimate)"]
    near = {**far, "reach_minutes": {"work-main": [50.0, "house_trip"]}}
    res = score_listing(b, L, near)
    assert res["rejected_by"] == [] and "commute" not in res["breakdown"]


def test_neighbourhood_from_house_analysis_and_zone(tmp_repo):
    b = bundle(tmp_repo)
    prefs = b.profile.kinds["rent"].preferences
    prefs["neighbourhood"].enabled = True                   # the example has transport + services instead
    prefs["transport"].enabled = prefs["services"].enabled = False
    L = {"listing_kind": "rent", "pet_status": "yes"}
    full = score_listing(b, L, {"services": 80, "transport": 60, "zone_services": 50})["breakdown"]["neighbourhood"]
    assert full["score"] == round(0.5 * 0.8 + 0.3 * 0.6 + 0.2 * 0.5, 3)
    assert "home services 80" in full["why"] and [r["name"] for r in full["detail"]["rows"]] == [
        "home services", "home transport", "zone services"]
    part = score_listing(b, L, {"services": 80, "transport": None, "zone_services": None})["breakdown"]["neighbourhood"]
    assert part["score"] == 0.8                                                     # renormalised to the one part
    none = score_listing(b, L, {"services": None, "transport": None, "zone_services": None})["breakdown"]["neighbourhood"]
    assert none["score"] is None


def test_value_scale_keeps_listings_in_the_running_and_reads_the_targets():
    from findhome.config.models import KindProfile
    from findhome.domain.value_scale import value_scale

    prof = KindProfile.model_validate({"enabled": True, "hard_filters": {"max_rent_sek": 12000, "min_size_m2": 30, "min_rooms_rok": 2},
                                       "preferences": {"cost": {"enabled": True, "weight": 1, "params": {}},
                                                       "space": {"enabled": True, "weight": 1, "params": {"ideal_size_m2": 50}}}})
    rows = [
        {"score": 0.7, "rejected_by": [], "status": "new", "rent_sek": 9000, "size_m2": 45, "rooms_rok": 2},
        {"score": 0.5, "rejected_by": [], "status": "shortlisted", "rent_sek": 11000, "size_m2": 55, "rooms_rok": 3},
        {"score": None, "rejected_by": ["max_rent_sek"], "status": "new", "rent_sek": 20000, "size_m2": 80, "rooms_rok": 4},
        {"score": 0.9, "rejected_by": [], "status": "rejected", "rent_sek": 5000, "size_m2": 20, "rooms_rok": 1},
    ]
    s = value_scale(rows, prof)
    f = s["fields"]
    assert s["n"] == 2                                                      # the hard-filtered and your rejected are out
    assert f["rent_sek"]["values"] == [9000.0, 11000.0] and f["rent_sek"]["better"] == "low"
    assert f["rent_sek"]["limit"] == 12000 and f["rent_sek"]["ideal"] == 9000           # 0.75 × max, as the cost group
    assert f["size_m2"]["ideal"] == 50 and f["rooms_rok"]["limit"] == 2
    assert f["rent_per_m2"]["values"] == [200.0, 200.0]
    assert s["move_in"] == {"from": None, "to": None, "slack_days": None}


def test_value_scale_carries_the_move_in_window():
    from findhome.config.models import KindProfile
    from findhome.domain.value_scale import value_scale

    prof = KindProfile.model_validate({"enabled": True, "hard_filters": {"move_in_from": dt.date(2030, 3, 1), "move_in_to": "2030-06-30"}})
    assert value_scale([], prof)["move_in"] == {"from": "2030-03-01", "to": "2030-06-30", "slack_days": None}
    assert value_scale([], None)["move_in"] == {"from": None, "to": None, "slack_days": None}


def test_transport_and_services_groups_hold_the_commute_and_flag_estimates(tmp_repo):
    b = bundle(tmp_repo)
    L = {"listing_kind": "rent", "pet_status": "yes"}
    loc = {"services": 70, "transport": 62.0, "transport_access": 50, "reach": 70, "estimated": True, "reach_weight": 0.6,
           "reach_weight_access": 0.4, "reach_rows": [{"name": "Work", "input": "30 min · estimate", "score": 0.75, "weight": 1.0}]}
    bd = score_listing(b, L, loc)["breakdown"]
    assert bd["transport"]["score"] == 0.62 and bd["transport"]["estimated"] is True and "estimate" in bd["transport"]["why"]
    assert [r["name"] for r in bd["transport"]["detail"]["rows"]] == ["access", "reach", "· Work"]
    assert bd["services"]["score"] == 0.7 and "estimated" not in bd["services"]
    assert "commute" not in bd                                    # the minutes to your points count once, in transport
    no_reach = score_listing(b, L, {**loc, "reach": None, "estimated": False})["breakdown"]
    assert "estimated" not in no_reach["transport"]


def test_move_in_slack_edges():
    hf = {"move_in_from": "2027-01-01", "move_in_to": "2027-06-01", "move_in_from_slack_days": 30}
    before = dt.date(2026, 11, 1)
    fails = lambda d: hard_filter_failures(hf, {"available_from": d}, today=before)    # noqa: E731
    assert fails("2026-12-02") == []                       # exactly from − 30 days
    assert fails("2026-12-01") == ["move_in_from_slack"]   # one day earlier
    assert fails(None) == []                               # unknown passes (an issue, not a rejection)
    assert hard_filter_failures({**hf, "move_in_from_slack_days": None}, {"available_from": "2020-01-01"}) == []


def test_a_home_available_now_is_judged_on_today():
    hf = {"move_in_from": "2030-03-01", "move_in_to": "2030-06-30", "move_in_from_slack_days": 30}
    nu = {"available_from": None, "attributes": {"move_in_raw": "Nu → Tillsvidare"}}
    passed = {"available_from": "2029-10-01"}              # a start date that has passed: you would move in today
    for home in (nu, passed, {**nu, "available_from": "2030-12-04"}):        # the ad's words win over a date
        assert hard_filter_failures(hf, home, today=dt.date(2029, 11, 1)) == ["move_in_from_slack"]
        assert hard_filter_failures(hf, home, today=dt.date(2030, 2, 10)) == []
        assert hard_filter_failures(hf, home, today=dt.date(2030, 7, 1)) == ["move_in_to"]


def test_space_blends_rooms_when_an_ideal_is_set():
    from findhome.domain.scoring import _space

    p, hf = {"ideal_size_m2": 55, "ideal_rooms_rok": 2}, {"min_size_m2": 40, "min_rooms_rok": 1}
    assert round(_space(p, hf, {"size_m2": 50, "rooms_rok": 1})[0], 2) == 0.47
    assert round(_space(p, hf, {"size_m2": 50, "rooms_rok": 2})[0], 2) == 0.77
    assert round(_space(p, hf, {"size_m2": 55, "rooms_rok": 2})[0], 2) == 1.0
    assert round(_space(p, hf, {"size_m2": 50, "rooms_rok": None})[0], 2) == 0.67    # unknown rooms: size only
    assert round(_space({"ideal_size_m2": 55}, hf, {"size_m2": 50, "rooms_rok": 1})[0], 2) == 0.67
