"""The feedback guess: weighted nearest neighbours over the homes you judged."""
from __future__ import annotations

from findhome.domain.feedback_guess import guess, label


def _home(i: int, lab: str, rent: int, size: int, transport: float, tags: list[str] | None = None, explicit: bool = False,
          lat: float = 59.33) -> dict:
    return {"id": i, "short_id": f"L-T{i:03d}", "label": lab, "explicit": explicit, "tags": tags or [], "rent_sek": rent,
            "size_m2": size, "rooms_rok": 2, "lat": lat, "lon": 18.06, "breakdown": {"transport": {"score": transport}}}


EXAMPLES = [
    _home(1, "dislike", 14500, 32, 0.2, ["too_small", "bad_commute"], explicit=True, lat=59.50),
    _home(2, "dislike", 14000, 30, 0.25, ["too_small"], explicit=True, lat=59.50),
    _home(3, "dislike", 13800, 34, 0.3, lat=59.49),
    _home(4, "like", 11000, 55, 0.9, ["bright"], explicit=True),
    _home(5, "like", 11500, 58, 0.85),
]


def test_label_from_feedback_then_status():
    assert label("new", "like") == "like" and label("shortlisted", "dislike") == "dislike"
    assert label("rejected", None) == "dislike" and label("applied", None) == "like"
    assert label("rejected", "neutral") == "dislike"                   # neutral feedback: the status decides
    assert label("new", None) is None and label("assigned_elsewhere", None) is None


def test_a_home_like_the_rejected_ones_is_guessed_dislike_with_their_tags():
    g = guess({"id": 99, "rent_sek": 14200, "size_m2": 31, "rooms_rok": 2, "lat": 59.50, "lon": 18.06,
               "breakdown": {"transport": {"score": 0.22}}}, EXAMPLES)
    assert g["polarity"] == "dislike" and g["p_like"] < 0.3 and g["n"] == 5
    assert g["tags"][0]["key"] == "too_small"
    assert {n["short_id"] for n in g["neighbours"]} <= {"L-T001", "L-T002", "L-T003"}


def test_a_home_like_the_liked_ones_is_guessed_like():
    g = guess({"id": 98, "rent_sek": 11200, "size_m2": 56, "rooms_rok": 2, "lat": 59.33, "lon": 18.06,
               "breakdown": {"transport": {"score": 0.88}}}, EXAMPLES)
    assert g["polarity"] == "like" and g["p_like"] > 0.7 and [t["key"] for t in g["tags"]] == ["bright"]


def test_no_guess_below_three_examples_and_never_from_the_home_itself():
    assert guess({"id": 1}, EXAMPLES[:2]) is None
    assert guess({"id": 1}, EXAMPLES[:3]) is None                      # the home itself is not an example


def test_auto_tags_from_fields_and_score_groups():
    from findhome.domain.feedback_guess import auto_tags

    rules = [{"tag": "balcony", "field": "has_balcony", "equals": True},
             {"tag": "pets_allowed", "field": "pet_status", "equals": "yes"},
             {"tag": "bad_commute", "score": "transport", "below": 0.4},
             {"tag": "good_value", "field": "contract_type", "one_of": ["first_hand"]},
             {"tag": "good_commute", "score": "total", "at_least": 0.8}]
    score = {"total": 0.82, "breakdown": {"transport": {"score": 0.3}}}
    home = {"has_balcony": True, "pet_status": "yes", "contract_type": "second_hand"}
    assert auto_tags(rules, home, score) == ["balcony", "pets_allowed", "bad_commute", "good_commute"]
    assert auto_tags(rules, {"has_balcony": None, "pet_status": "ask"}, None) == []   # unknown values never match


RULES = [{"tag": "balcony", "field": "has_balcony", "equals": True},
         {"tag": "pets_allowed", "field": "pet_status", "equals": "yes"},
         {"tag": "no_pets", "field": "pet_status", "equals": "no"},
         {"tag": "cat_friendly", "field": "pet_status", "equals": "yes", "tick": False},
         {"tag": "unfurnished", "field": "furnished", "equals": False},
         {"tag": "short_contract", "field": "contract_type", "equals": "second_hand", "tick": False},
         {"tag": "short_contract", "field": "max_duration_months", "below": 12}]


def test_a_known_fact_ticks_its_tag_or_rules_it_out_and_an_unknown_one_decides_nothing():
    from findhome.domain.feedback_guess import auto_tags, decided

    furnished = {"furnished": True, "has_balcony": False, "pet_status": "no", "contract_type": "first_hand"}
    assert decided(RULES, furnished, None) == {"balcony": False, "pets_allowed": False, "no_pets": True,
                                               "cat_friendly": False, "unfurnished": False, "short_contract": False}
    assert auto_tags(RULES, furnished, None) == ["no_pets"]
    # pets allowed: cat friendly stays open (tick: false); a second-hand lease of 6 months is short, of 24 it is not
    home = {"furnished": False, "pet_status": "yes", "contract_type": "second_hand", "max_duration_months": 6}
    assert decided(RULES, home, None) == {"pets_allowed": True, "no_pets": False, "unfurnished": True,
                                          "short_contract": True}
    assert decided(RULES, {**home, "max_duration_months": 24}, None)["short_contract"] is False
    # not known: nothing decided
    assert decided(RULES, {"furnished": None, "pet_status": "ask"}, None) == {}
    assert decided(RULES, {"pet_status": "conflict", "contract_type": "second_hand"}, None) == {}


def test_the_guess_never_offers_a_tag_the_homes_facts_decide():
    from findhome.domain.feedback_guess import decided

    examples = [_home(i, "dislike", 14000, 31, 0.25, ["unfurnished", "too_small", "no_pets"], explicit=True, lat=59.50)
                for i in range(1, 4)]
    target = {"id": 99, "rent_sek": 14100, "size_m2": 31, "rooms_rok": 2, "lat": 59.50, "lon": 18.06,
              "breakdown": {"transport": {"score": 0.25}}}
    open_ = [t["key"] for t in guess(target, examples, decided(RULES, target, None))["tags"]]
    assert set(open_) == {"unfurnished", "too_small", "no_pets"}                  # facts unknown: the guess decides
    known = {**target, "furnished": True, "pet_status": "yes"}
    tags = [t["key"] for t in guess(known, examples, decided(RULES, known, None))["tags"]]
    assert tags == ["too_small"]                                                  # furnished, pets allowed: ruled out
    no_pets = {**target, "pet_status": "no"}
    assert "no_pets" not in [t["key"] for t in guess(no_pets, examples, decided(RULES, no_pets, None))["tags"]]


def test_all_tags_gives_the_chance_of_every_open_tag_for_ordering_the_chips():
    target = {"id": 99, "rent_sek": 14200, "size_m2": 31, "rooms_rok": 2, "lat": 59.50, "lon": 18.06,
              "breakdown": {"transport": {"score": 0.22}}}
    assert "tag_p" not in guess(target, EXAMPLES)                                    # the lists stay light
    p = guess(target, EXAMPLES, all_tags=True)["tag_p"]
    assert set(p) == {"too_small", "bad_commute", "bright"}
    assert p["too_small"] > p["bad_commute"] > p["bright"] > 0                       # beyond the top 4 and the threshold
    assert "too_small" not in guess(target, EXAMPLES, {"too_small": False}, all_tags=True)["tag_p"]
