"""Chat page: the context pack, settled facts, language, the section merge and the usual questions (no database)."""
from __future__ import annotations

from datetime import date

import pytest
from chat_fixtures import EN, SV, listing, pack

from findhome.chat.context import SECTION_ORDER, detect_language, render_pack, settled_facts
from findhome.chat.sections import check_path, questions_for, sections_view, validate_contact, with_section
from findhome.config.loader import load_all, read_yaml


@pytest.fixture(scope="module")
def bundle(shared_repo):
    return load_all(shared_repo / "config", shared_repo / "sites")


@pytest.fixture(scope="module")
def contact(shared_repo):
    return read_yaml(shared_repo / "config" / "contact.yaml")


def test_settled_facts_for_pets_contract_and_utilities():
    yes = settled_facts(listing(pet_status="yes", pet_source="site", pet_evidence="Husdjur tillåtet"))
    assert yes[0]["fact"] == "pets are allowed" and "Husdjur" in yes[0]["quote"]
    no = settled_facts(listing(pet_status="no", pet_source="user", pet_evidence="djurfri"))
    assert "red flag" in no[0]["fact"]
    assert not any("pets" in s["fact"] for s in settled_facts(listing()))
    fixed = settled_facts(listing(contract_end=date(2027, 6, 30), attributes={"utilities": ["El ingår i hyran", "Vatten"]}))
    facts = [s["fact"] for s in fixed]
    assert "fixed term until 2027-06-30" in facts and "included in the rent: El ingår i hyran" in facts
    assert not any("Vatten" in f for f in facts)


def test_language_detection():
    assert detect_language(SV) == "sv" and detect_language(EN) == "en"
    assert detect_language(SV + " For English scroll down. " + EN) == "mixed"
    assert detect_language("2 rok 48 kvm") == "other"


def test_pack_renders_in_a_fixed_order_and_keeps_the_full_text():
    long = SV * 60
    text = render_pack(pack(description_excerpt=long))
    heads = [line[3:] for line in text.splitlines() if line.startswith("## ")]
    assert heads == list(SECTION_ORDER)
    assert long[:5000] in text                                   # not cut like the digest
    assert render_pack(pack()) == render_pack(pack())            # same listing, same prefix


def test_an_edited_section_is_checked_and_a_bad_one_is_refused(bundle, contact, shared_repo):
    merged = with_section(contact, "instructions", "Write short.")
    merged = with_section(merged, "sites/qasa", {"channel": "x", "max_chars": 500})
    assert merged["instructions"] == "Write short." and merged["sites"]["qasa"]["max_chars"] == 500
    assert contact["instructions"] != "Write short."             # the loaded document is untouched
    schemas = shared_repo / "config" / "schemas"
    assert validate_contact(merged, bundle, schemas_dir=schemas) == []
    bad = with_section(contact, "pets", [{"name": "Misse"}])      # species is required
    assert validate_contact(bad, bundle, schemas_dir=schemas)
    assert validate_contact(with_section(contact, "sites/nowhere", {"channel": "x"}), bundle, schemas_dir=schemas)
    view = sections_view(contact, "qasa")
    assert [c["path"] for c in view][-1] == "sites/qasa"
    assert next(c for c in view if c["path"] == "pets")["value"] == contact["pets"]
    with pytest.raises(ValueError):
        check_path("defaults/model")


def test_pet_question_is_skipped_when_pets_are_allowed(contact):
    def keep(p):
        return {q["id"]: q["keep"] for q in questions_for(contact, p)}

    assert keep(pack(pet_status="yes", pet_source="site"))["pets"] is False
    assert keep(pack(pet_status="unknown"))["pets"] is True
    assert keep(pack())["included"] == "model" and keep(pack())["viewing"] is True
    reason = next(q for q in questions_for(contact, pack(pet_status="yes", pet_source="site")) if q["id"] == "pets")["reason"]
    assert "pets are allowed" in reason


def test_section_yaml_round_trip(contact):
    from findhome.chat.sections import from_yaml, to_yaml

    for path in ("me", "pets", "usual_questions"):
        assert from_yaml(to_yaml(contact[path])) == contact[path]
    assert from_yaml(to_yaml(contact["instructions"])).strip() == contact["instructions"].strip()
    assert to_yaml(contact["me"]).splitlines()[1].startswith("presentation: |")
    with pytest.raises(ValueError):
        from_yaml("a: [1, 2")
