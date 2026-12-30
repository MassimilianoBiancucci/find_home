"""Chat page API with a fake `claude` (tests/fixtures/fake_claude.py): alerts → message → refine on one session,
the run kind, saving a section to contact.yaml and Mark as sent."""
from __future__ import annotations

import json
import shutil
import time
from pathlib import Path

import pytest

from findhome.config.loader import read_yaml
from findhome.core.paths import repo_root

FAKE = Path(__file__).resolve().parents[1] / "fixtures" / "fake_claude.py"


@pytest.fixture
def chat(client, sample_listings, monkeypatch):
    monkeypatch.setenv("FINDHOME_CLAUDE_BIN", str(FAKE))
    items = client.post("/api/ingest/listings", json={"listings": sample_listings}).json()["items"]
    short_id = items[0]["short_id"]
    conv = client.post("/api/chat/conversations", json={"listing": short_id}).json()
    yield client, short_id, conv
    for run in client.get("/api/runs?kind=chat&limit=50").json()["agent_runs"]:
        shutil.rmtree(repo_root() / run["run_dir"], ignore_errors=True)


def _turn(client, conv_id: str, body: dict) -> dict:
    res = client.post(f"/api/chat/conversations/{conv_id}/turns", json=body)
    assert res.status_code == 202, res.text
    for _ in range(100):
        view = client.get(f"/api/chat/conversations/{conv_id}").json()
        if view["running"] is None:
            return view
        time.sleep(0.1)
    raise AssertionError("the turn never finished")


def _argv(client, view: dict, seq: int) -> list[str]:
    run_id = next(t for t in view["turns"] if t["seq"] == seq)["agent_run_id"]
    run = client.get(f"/api/agent-runs/{run_id}").json()
    return json.loads((repo_root() / run["run_dir"] / "argv.json").read_text())


def test_alerts_message_refine_on_one_session(chat):
    client, short_id, conv = chat
    cid = conv["id"]
    assert client.post(f"/api/chat/conversations/{cid}/turns", json={"function": "refine"}).status_code == 409
    view = _turn(client, cid, {"function": "alerts"})
    assert [a["kind"] for a in view["alerts"]] == ["contradiction", "red_flag", "answered"]
    assert [a["selected"] for a in view["alerts"]] == [True, False, False]
    red = view["alerts"][1]
    client.patch(f"/api/chat/alerts/{red['id']}", json={"selected": True, "question_edit": "Is a private tenant OK?"})
    view = _turn(client, cid, {"function": "message", "controls": {"tone": "formal", "model": "haiku"}})
    view = _turn(client, cid, {"function": "refine", "text": "shorter please", "controls": {"tone": "formal",
                                                                                            "model": "haiku"}})
    assert [v["version"] for v in view["versions"]] == [1, 2] and view["versions"][1]["body"].endswith("kort")
    assert view["versions"][0]["placeholders"] == ["[age]"]
    assert float(view["cost_usd"]) == pytest.approx(0.0375)
    first, second, third = (_argv(client, view, n) for n in (1, 2, 3))
    session = conv["session_id"]
    assert first[first.index("--session-id") + 1] == session and "--resume" not in first
    assert second[second.index("--resume") + 1] == session and third[third.index("--resume") + 1] == session
    assert first[first.index("--json-schema") + 1] == second[second.index("--json-schema") + 1]   # cache-friendly
    assert first[first.index("--tools") + 1] == ""
    turns = view["turns"]
    assert [t["full_prompt"] for t in turns] == [True, False, False]
    assert turns[1]["cache_lost"] is True                       # sonnet (alerts default) → haiku
    prompt2 = client.get(f"/api/chat/turns/{turns[1]['id']}/prompt").json()
    assert "Is a private tenant OK?" in prompt2["prompt"] and "# Listing" not in prompt2["prompt"]
    assert prompt2["system_prompt_file"].endswith("prompts/contact/system.md")
    prompt3 = client.get(f"/api/chat/turns/{turns[2]['id']}/prompt").json()["prompt"]
    assert "shorter please" in prompt3
    # chat runs stay out of the Runs page unless asked for
    assert not any(r["kind"] == "chat" for r in client.get("/api/runs").json()["agent_runs"])
    assert len(client.get("/api/runs?kind=chat").json()["agent_runs"]) == 3
    assert "contact_chat" not in {p["name"] for p in client.get("/api/agent-profiles").json()["items"]}
    listed = client.get(f"/api/chat/conversations?listing={short_id}").json()["items"]
    assert listed[0]["versions"] == 2 and listed[0]["turns"] == 3


def test_simple_message_then_questions_with_the_pets_left_out(chat):
    client, short_id, conv = chat
    cid = conv["id"]
    view = _turn(client, cid, {"function": "intro"})
    turn = view["turns"][0]
    assert turn["status"] == "ok" and turn["controls"]["mention_pets"] is False       # contact.yaml default
    prompt = client.get(f"/api/chat/turns/{turn['id']}/prompt").json()["prompt"]
    assert "# Task: write a simple first message" in prompt and "pets: leave them out" in prompt
    view = _turn(client, cid, {"function": "alerts"})
    view = _turn(client, cid, {"function": "questions", "text": "The landlord replied: viewing on Sunday"})
    prompt = client.get(f"/api/chat/turns/{view['turns'][-1]['id']}/prompt").json()["prompt"]
    assert "# Task: write the questions" in prompt and "What is the total monthly cost?" in prompt
    assert "Are two indoor cats OK?" not in prompt and "viewing on Sunday" in prompt
    view = _turn(client, cid, {"function": "refine", "text": "shorter", "controls": {"mention_pets": True}})
    refine = client.get(f"/api/chat/turns/{view['turns'][-1]['id']}/prompt").json()["prompt"]
    assert "pets: mention them" in refine and "(was leave them out" in refine
    assert [(v["version"], v["kind"]) for v in view["versions"]] == [(1, "intro"), (2, "questions"), (3, "questions")]


def test_the_simple_message_as_the_best_tenant(chat):
    client, _short_id, conv = chat
    prompt = lambda view: client.get(f"/api/chat/turns/{view['turns'][-1]['id']}/prompt").json()["prompt"]    # noqa: E731
    view = _turn(client, conv["id"], {"function": "intro"})
    assert view["turns"][-1]["controls"]["pitch"] is False and "- pitch: standard" in prompt(view)
    view = _turn(client, conv["id"], {"function": "refine", "controls": {"pitch": True}})
    assert "pitch: best tenant" in prompt(view) and "(was standard" in prompt(view)
    view = _turn(client, conv["id"], {"function": "intro", "controls": {"pitch": True}})
    assert "- pitch: best tenant" in prompt(view) and "well placed for their work" in prompt(view)


def test_a_bad_output_is_an_error_with_the_raw_text(chat):
    client, _, conv = chat
    view = _turn(client, conv["id"], {"function": "alerts", "text": "BAD_OUTPUT"})
    turn = view["turns"][0]
    assert turn["status"] == "error" and "no 'alerts' part" in turn["error"]
    assert turn["output"]["session_started"] is True
    # the session exists: the next turn resumes it
    view = _turn(client, conv["id"], {"function": "alerts"})
    assert "--resume" in _argv(client, view, 2)


def test_a_saved_section_is_written_to_contact_yaml_and_sent(chat, test_repo):
    client, short_id, conv = chat
    base = f"/api/chat/listings/{short_id}"
    res = client.get(f"{base}/resources").json()
    assert {s["path"] for s in res["sections"]} >= {"me", "pets", "usual_questions", "instructions"}
    assert res["pack"]["rendered"].startswith("## Facts") and res["templates"][0]["name"] == "system.md"
    bad = client.put(f"{base}/contact/pets", json={"value": [{"name": "Misse"}]})
    assert bad.status_code == 422                                 # the edited file would be invalid: nothing written
    assert client.put(f"{base}/contact/defaults", json={"value": {}}).status_code == 422     # not an editable section
    assert read_yaml(test_repo / "config" / "contact.yaml")["pets"][0].get("species")
    ok = client.put(f"{base}/contact/instructions", json={"yaml": "Never mention parking."}).json()
    card = next(s for s in ok["sections"] if s["path"] == "instructions")
    assert card["value"] == "Never mention parking."
    assert read_yaml(test_repo / "config" / "contact.yaml")["instructions"] == "Never mention parking."
    assert "# signature" in (test_repo / "config" / "contact.yaml").read_text()          # comments kept
    view = _turn(client, conv["id"], {"function": "alerts"})
    assert "Never mention parking." in client.get(f"/api/chat/turns/{view['turns'][0]['id']}/prompt").json()["prompt"]
    view = _turn(client, conv["id"], {"function": "message"})
    assert client.post(f"/api/chat/conversations/{conv['id']}/sent", json={"version": 9}).status_code == 422
    sent = client.post(f"/api/chat/conversations/{conv['id']}/sent", json={"version": 1}).json()
    assert sent["sent_version"] == 1 and sent["status_change"]["to"] == "contacted"
    events = client.get(f"/api/listings/{short_id}").json()["events"]
    assert events[-1]["to_status"] == "contacted" and "v1 sent" in events[-1]["note"]
