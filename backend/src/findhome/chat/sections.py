"""contact.yaml sections, a listing's overrides on top of them, and which usual questions a message keeps.

An override replaces the value at its path whole, for one listing, until **Apply permanently** writes it to
contact.yaml. The merged document is checked like the file itself (schema, model, cross-file checks), so an
override that the loader would refuse is refused when saved. Guide: guide/architecture/chat.md#sections-and-overrides.
"""
from __future__ import annotations

import copy
import io
from typing import Any

from ruamel.yaml import YAML
from ruamel.yaml.scalarstring import LiteralScalarString

from findhome.config import models as m
from findhome.config.loader import _contact_checks, _jsonable, schema_errors

# the sections the Chat page shows as cards, and the override paths (contact.yaml keys, "/"-separated)
SECTIONS = {"me": "About me", "pets": "Pets", "usual_questions": "Usual questions", "instructions": "Instructions"}


def section_paths(origin_site: str | None) -> list[str]:
    return [*SECTIONS, *([f"sites/{origin_site}"] if origin_site else [])]


def label(path: str) -> str:
    return SECTIONS.get(path) or f"Site note: {path.split('/', 1)[1]}"


def check_path(path: str) -> None:
    parts = path.split("/")
    if not (path in SECTIONS or (len(parts) == 2 and parts[0] == "sites" and parts[1])):
        raise ValueError(f"'{path}' is not an overridable section (one of {', '.join(SECTIONS)}, sites/<slug>)")


def get_path(doc: dict[str, Any], path: str) -> Any:
    node: Any = doc
    for part in path.split("/"):
        if not isinstance(node, dict) or part not in node:
            return None
        node = node[part]
    return node


def _set_path(doc: dict[str, Any], path: str, value: Any) -> None:
    *head, last = path.split("/")
    node = doc
    for part in head:
        node = node.setdefault(part, {})
    node[last] = value


def merge_sections(contact: dict[str, Any], overrides: dict[str, Any]) -> dict[str, Any]:
    out = copy.deepcopy(contact)
    for path, value in overrides.items():
        _set_path(out, path, copy.deepcopy(value))
    return out


def validate_contact(doc: dict[str, Any], bundle, label_: str = "contact.yaml with this listing's overrides",
                     schemas_dir=None) -> list[str]:
    errors = schema_errors(schemas_dir or bundle_schemas_dir(), "contact", doc, label_)
    if errors:
        return errors
    errors = _contact_checks(doc, bundle.sites)
    if errors:
        return errors
    try:
        m.ContactConfig.model_validate(doc)
    except Exception as exc:  # noqa: BLE001 - report any model error as text
        return [f"{label_}: {exc}"]
    return []


def bundle_schemas_dir():
    from findhome.config.store import get_store

    return get_store().cdir / "schemas"


def sections_view(contact: dict[str, Any], overrides: dict[str, Any], origin_site: str | None) -> list[dict[str, Any]]:
    """One card per section: its base value (contact.yaml), the listing's override and the value the prompt uses."""
    effective = merge_sections(contact, overrides)
    return [{"path": p, "label": label(p), "base": get_path(contact, p), "override": overrides.get(p),
             "overridden": p in overrides, "effective": get_path(effective, p), "yaml": to_yaml(get_path(effective, p))}
            for p in section_paths(origin_site)]


def questions_for(effective: dict[str, Any], pack) -> list[dict[str, Any]]:
    """Your usual questions with the decision for this listing: keep = true (asked), false (skipped, with the reason)
    or "model" (asked unless the ad answers it; the alerts mark it answered or missing). `pets_not_confirmed` is decided
    here, from the pet status the app already settled by its precedence (user > agent > site > keywords)."""
    pet, src = (pack.pets or {}).get("status"), (pack.pets or {}).get("source") or "?"
    out = []
    for q in effective.get("usual_questions") or []:
        when = q.get("when")
        if when == "always":
            keep, why = True, "always asked"
        elif when == "pets_not_confirmed" and pet == "yes":
            keep, why = False, f"skipped: pets are allowed (pet status yes, from {src})"
        elif when == "pets_not_confirmed" and pet == "no":
            keep, why = False, f"skipped: the ad refuses pets (from {src}); see the red flag"
        elif when == "pets_not_confirmed":
            keep, why = True, f"asked: pet status is {pet or 'unknown'}"
        else:
            keep, why = "model", "asked unless the ad answers it"
        out.append({**q, "keep": keep, "reason": why})
    return out


def _literal(value: Any) -> Any:
    if isinstance(value, str) and "\n" in value:
        return LiteralScalarString(value if value.endswith("\n") else value + "\n")
    if isinstance(value, dict):
        return {k: _literal(v) for k, v in value.items()}
    if isinstance(value, list):
        return [_literal(v) for v in value]
    return value


def to_yaml(value: Any) -> str:
    """A section's value as the YAML the Chat page's editor shows (multi-line text as a | block)."""
    return "" if value is None else _yaml(_literal(value))


def from_yaml(text: str) -> Any:
    """The edited YAML of a section card back to a value; raises ValueError on a YAML error."""
    try:
        return _jsonable(YAML(typ="safe", pure=True).load(text))
    except Exception as exc:  # noqa: BLE001 - any parse error is the user's to fix
        raise ValueError(f"YAML error: {exc}") from exc


def _yaml(value: Any) -> str:
    y = YAML()
    y.default_flow_style = False
    y.width = 120
    buf = io.StringIO()
    y.dump(value, buf)
    return buf.getvalue().rstrip()


def render_sections(effective: dict[str, Any], origin_site: str | None) -> str:
    """The prompt's "About me" block: who you are, your pets, your instructions and the listing's site note."""
    block: dict[str, Any] = {"me": effective.get("me"), "pets": effective.get("pets") or []}
    if (effective.get("instructions") or "").strip():
        block["instructions"] = effective["instructions"]
    note = (effective.get("sites") or {}).get(origin_site or "")
    if note:
        block["site_note"] = {"site": origin_site, **note}
    return _yaml(block)


def render_questions(questions: list[dict[str, Any]]) -> str:
    lines = []
    for q in questions:
        mark = {True: "ask", False: "skip", "model": "ask unless the ad answers it"}[q["keep"]]
        lines.append(f"- [{q['id']}] ({q['topic']}; {mark}) {q['text']}" + ("" if q["keep"] is not False else f" — {q['reason']}"))
    return "\n".join(lines) or "- (none)"
