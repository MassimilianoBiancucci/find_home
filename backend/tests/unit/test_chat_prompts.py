"""Chat page: FULL / DELTA prompts, the slot filler, the output schemas and the default alert selection."""
from __future__ import annotations

import json

import pytest
from chat_fixtures import pack

from findhome.chat.prompts import PromptError, fill, render
from findhome.chat.schemas import combined_json, default_selected, validate
from findhome.chat.sections import questions_for, with_section
from findhome.config.loader import read_yaml

CONTROLS = {"language": "Swedish (the ad's language)", "translation": "none", "tone": "friendly: Warm.",
            "length": "medium, 100 to 170 words", "channel": "Qasa application text"}


@pytest.fixture(scope="module")
def contact(shared_repo):
    return read_yaml(shared_repo / "config" / "contact.yaml")


def _render(function, contact, seen, p=None, **kw):
    p = p or pack()
    return render(function, pack=p, effective=contact, questions=questions_for(contact, p), alerts=kw.get("alerts", []),
                  controls=CONTROLS, changes=kw.get("changes", []), user_text=kw.get("text"), seen=seen)


def test_full_then_delta_then_full_after_your_details_change(contact):
    first = _render("alerts", contact, {})
    assert first.full and "# Listing L-TEST" in first.prompt and "# About me" in first.prompt
    assert "# Task: find what to ask" in first.prompt
    again = _render("message", contact, first.seen, alerts=[{"kind": "missing", "question": "Is electricity included?",
                                                             "question_edit": None, "text": "x"}])
    assert not again.full and "# Listing" not in again.prompt and "Is electricity included?" in again.prompt
    changed = with_section(contact, "instructions", "No emojis.")
    after = _render("refine", changed, again.seen, changes=["tone: formal (was friendly)"], text="shorter")
    assert after.full and "# About me (updated" in after.prompt and "# Listing" not in after.prompt
    assert "tone: formal (was friendly)" in after.prompt and "shorter" in after.prompt
    moved = _render("refine", contact, first.seen, p=pack(rent_sek=9500))
    assert "# Listing L-TEST (updated" in moved.prompt


def test_an_edited_question_wins(contact):
    r = _render("message", contact, {}, alerts=[{"kind": "ambiguous", "question": "A?", "question_edit": "B?", "text": "t"}])
    assert "B?" in r.prompt and "A?" not in r.prompt


def test_unknown_or_missing_slots_raise():
    assert fill("a {{x}} b", {"x": "1"}) == "a 1 b"
    with pytest.raises(PromptError, match="missing"):
        fill("{{x}} {{y}}", {"x": "1"})
    with pytest.raises(PromptError, match="unknown"):
        fill("{{x}}", {"x": "1", "z": "2"})


def test_output_schemas_and_default_selection():
    ok = {"alerts": {"language": "sv", "alerts": [{"kind": "contradiction", "text": "Rent differs", "topic": "costs"}]}}
    part, errors = validate("alerts", ok)
    assert part and not errors
    _, errors = validate("alerts", {"alerts": {"language": "sv", "alerts": [{"kind": "maybe", "text": "x"}]}})
    assert errors
    _, errors = validate("message", ok)                         # the message part is missing
    assert errors == ["the output has no 'message' part"]
    part, _ = validate("refine", {"message": {"language": "sv", "body": "Hej", "placeholders": ["[age]"]}})
    assert part["body"] == "Hej"
    schema = json.loads(combined_json())
    assert set(schema["properties"]) == {"alerts", "message"} and combined_json() == combined_json()
    assert [default_selected(k) for k in ("missing", "ambiguous", "contradiction", "red_flag", "answered")] == \
        [True, True, True, False, False]


def test_prompts_rendered_from_the_example_hold_only_example_values(contact, repo_root):
    """Tests render with the committed example; nothing from the real config/contact.yaml may reach them."""
    real = repo_root / "config" / "contact.yaml"
    prompt = _render("message", contact, {}).prompt
    assert "Alex" in prompt                                     # the example's fictional name
    if real.exists():
        mine = read_yaml(real)
        name = (mine.get("me") or {}).get("first_name")
        if name and name != "Alex":
            assert name not in prompt
