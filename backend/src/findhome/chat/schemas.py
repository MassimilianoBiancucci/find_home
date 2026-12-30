"""The structured output of chat turns: one combined schema for the CLI, one schema per function for the app.

Every turn passes the same combined schema (`alerts` and `message` parts, both optional) to `--json-schema`. The
schema is a tool definition at the head of the prompt, so changing it between turns would rewrite the prompt cache;
keeping it fixed lets every resumed turn read the cache. The app then validates the part the function needs.
"""
from __future__ import annotations

import json
from typing import Any

from jsonschema import Draft202012Validator

from findhome.chat.prompts import prompts_dir

PART = {"alerts": "alerts", "intro": "message", "questions": "message", "message": "message", "refine": "message"}
FILES = {"alerts": "alerts.schema.json", "message": "message.schema.json"}
SELECTED_KINDS = ("missing", "ambiguous", "contradiction")     # ticked by default; red flags and answered are not


def load(part: str) -> dict[str, Any]:
    return json.loads((prompts_dir() / FILES[part]).read_text(encoding="utf-8"))


def combined_json() -> str:
    """The `--json-schema` value of every turn: compact and key-sorted, so it is byte-identical across turns."""
    schema = {"type": "object", "additionalProperties": False,
              "properties": {"alerts": load("alerts"), "message": load("message")}}
    return json.dumps(schema, sort_keys=True, separators=(",", ":"), ensure_ascii=False)


def validate(function: str, output: Any) -> tuple[dict[str, Any] | None, list[str]]:
    """The part of the structured output this function needs, or the reasons it does not fit."""
    part = PART[function]
    if not isinstance(output, dict) or not isinstance(output.get(part), dict):
        return None, [f"the output has no '{part}' part"]
    errors = sorted(Draft202012Validator(load(part)).iter_errors(output[part]), key=lambda e: list(e.path))
    if errors:
        return None, [f"{part}/{'/'.join(map(str, e.path))}: {e.message}" for e in errors[:5]]
    return output[part], []


def default_selected(kind: str) -> bool:
    return kind in SELECTED_KINDS
