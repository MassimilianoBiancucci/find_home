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
