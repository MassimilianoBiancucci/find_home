"""The building's age class from its build year, and the feedback tags it decides."""
from __future__ import annotations

from findhome.domain.building import building_age, era
from findhome.domain.feedback_guess import auto_tags, decided, features


def test_age_classes_in_estate_agent_terms():
    assert building_age(None) is None and building_age(0) is None
    assert building_age(1912, 2026) == "pre_war" and building_age(1939, 2026) == "pre_war"
    assert building_age(1940, 2026) == "post_war" and building_age(1968, 2026) == "post_war"
    assert building_age(1975, 2026) == "post_war" and building_age(1976, 2026) == "modern"
    assert building_age(2020, 2026) == "modern" and building_age(2021, 2026) == "new_build"
    assert building_age(2027, 2026) == "new_build"                    # still being built
    assert era(1905) == "sekelskifte and 1920s classicism" and era(1968) == "miljonprogrammet" and era(2010) == "21st century"


RULES = [{"tag": "new_build", "field": "building_age", "equals": "new_build"},
         {"tag": "old_building", "field": "building_age", "one_of": ["pre_war", "post_war"]}]


def test_the_build_year_decides_the_new_and_old_building_tags():
    assert auto_tags(RULES, {"build_year": 1968}, None) == ["old_building"]
    assert decided(RULES, {"build_year": 1968}, None) == {"new_build": False, "old_building": True}
    assert decided(RULES, {"build_year": 1995}, None) == {"new_build": False, "old_building": False}
    assert decided(RULES, {"build_year": None}, None) == {}               # no year: the guess decides
    assert "build_year" in features({"build_year": 1962}) and "build_year" not in features({})


def test_the_floor_decides_the_ground_floor_tag(shared_repo):
    from findhome.config.loader import load_all

    rules = load_all(shared_repo / "config", shared_repo / "sites").tags.auto_tags
    assert "ground_floor" in auto_tags(rules, {"floor": 0}, None)
    assert "ground_floor" in auto_tags(rules, {"floor": -1}, None)                  # souterrain
    assert decided(rules, {"floor": 2}, None).get("ground_floor") is False           # never guessed above the ground
    assert "ground_floor" not in decided(rules, {"floor": None}, None)               # unknown: left to the guess
