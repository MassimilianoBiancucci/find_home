"""Render a chat turn's prompt from the templates in .agents/skills/find-home/prompts/contact/.

A turn resumes the conversation's Claude session, which already holds what earlier turns sent. So a prompt carries
the listing (the context pack) and your details (contact.yaml sections) only when the
session has not seen them: on the first turn, or after either changed (a FULL prompt). Otherwise it sends only the
task (a DELTA prompt). What the session has seen is a pair of hashes stored with each turn (`chat_turns.seen`).
Guide: guide/architecture/chat.md#prompts.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Any

from findhome.chat.context import ContextPack, render_pack, text_hash
from findhome.chat.sections import render_questions, render_sections
from findhome.core.paths import repo_root

TEMPLATES = {"alerts": "alerts.md", "intro": "intro.md", "questions": "questions.md", "message": "message.md",
             "refine": "refine.md"}
MESSAGE_SETTINGS = ("language", "translation", "tone", "length", "channel", "pets")
SLOT = re.compile(r"\{\{(\w+)\}\}")
LANGUAGES = {"sv": "Swedish", "en": "English", "de": "German", "fr": "French", "es": "Spanish", "it": "Italian",
             "fi": "Finnish", "no": "Norwegian", "da": "Danish", "pl": "Polish"}


class PromptError(Exception):
    pass


def prompts_dir() -> Path:
    return repo_root() / ".agents" / "skills" / "find-home" / "prompts" / "contact"


def system_prompt_file() -> Path:
    return prompts_dir() / "system.md"


@lru_cache(maxsize=16)
def _read(path: str, mtime: float) -> str:
    return Path(path).read_text(encoding="utf-8")


def template(name: str) -> str:
    path = prompts_dir() / name
    return _read(str(path), path.stat().st_mtime)


def fill(text: str, slots: dict[str, str]) -> str:
    """Replace every {{slot}}. A slot the template has but `slots` lacks, or a value for a slot the template does not
    have, raises: a template and the code that fills it never drift apart silently."""
    wanted = set(SLOT.findall(text))
    missing, unknown = wanted - set(slots), set(slots) - wanted
    if missing or unknown:
        raise PromptError(f"template slots: missing {sorted(missing)}, unknown {sorted(unknown)}")
    return SLOT.sub(lambda mt: slots[mt.group(1)], text)


def language_name(code: str | None, pack_language: str) -> str:
    if not code or code == "ad":
        if pack_language == "en":
            return "English (the ad's language)"
        if pack_language == "mixed":
            return "Swedish (the ad is in Swedish and English)"
        return "Swedish (the ad's language)" if pack_language == "sv" else "the ad's language"
    return LANGUAGES.get(code, code)


@dataclass
class Rendered:
    prompt: str
    seen: dict[str, str]          # the hashes the session holds after this turn
    full: bool                    # the listing or your details were sent in this prompt


def _about(effective: dict[str, Any], questions: list[dict[str, Any]], origin_site: str | None) -> str:
    return render_sections(effective, origin_site) + "\n\n## My usual questions\n" + render_questions(questions)


def is_pet_question(q: dict[str, Any]) -> bool:
    return q.get("when") == "pets_not_confirmed" or q.get("topic") == "pets"


def task_slots(function: str, *, alerts: list[dict[str, Any]], questions: list[dict[str, Any]],
               controls: dict[str, str], changes: list[str], user_text: str | None,
               mention_pets: bool = True) -> dict[str, str]:
    """The template's slots. With the pets left out, the pet questions and the pet alerts are not passed at all, so
    the message cannot ask them."""
    said = (user_text or "").strip()
    adds = f"The tenant adds:\n{said}" if said else ""
    if function == "alerts":
        return {"user_text": adds}
    settings = {k: controls[k] for k in MESSAGE_SETTINGS}
    if function == "intro":
        return {**settings, "pitch": controls["pitch"], "user_text": adds}
    if function in ("message", "questions"):
        if not mention_pets:
            alerts = [a for a in alerts if a.get("topic") != "pets"]
            questions = [q for q in questions if not is_pet_question(q)]
        ticked = [f"- ({a['kind']}) {a.get('question_edit') or a.get('question') or a['text']}" for a in alerts]
        kept = [q for q in questions if q["keep"] is not False]
        return {**settings,
                "alerts": "\n".join(ticked) or "(no alerts were reviewed: use the listing and the usual questions)",
                "questions": render_questions(kept), "user_text": adds}
    if function == "refine":
        return {"changes": "Settings changed for this version:\n" + "\n".join(f"- {c}" for c in changes)
                           if changes else "No setting changed.",
                "user_text": said or "(nothing more: apply the settings above)"}
    raise PromptError(f"unknown function '{function}'")


def render(function: str, *, pack: ContextPack, effective: dict[str, Any], questions: list[dict[str, Any]],
           alerts: list[dict[str, Any]], controls: dict[str, str], changes: list[str], user_text: str | None,
           seen: dict[str, str], mention_pets: bool = True) -> Rendered:
    pack_text = render_pack(pack)
    about = _about(effective, questions, pack.origin_site)
    now = {"pack": text_hash(pack_text), "sections": text_hash(about)}
    parts: list[str] = []
    if seen.get("pack") != now["pack"]:
        head = f"# Listing {pack.short_id}" + (" (updated: this replaces the listing above)" if seen.get("pack") else "")
        parts.append(f"{head}\n\n{pack_text}")
    if seen.get("sections") != now["sections"]:
        head = "# About me" + (" (updated: this replaces my details above)" if seen.get("sections") else "")
        parts.append(f"{head}\n\n{about}")
    full = bool(parts)
    parts.append(fill(template(TEMPLATES[function]), task_slots(function, alerts=alerts, questions=questions,
                                                                  controls=controls, changes=changes,
                                                                  user_text=user_text,
                                                                  mention_pets=mention_pets)).rstrip())
    return Rendered(prompt="\n\n".join(parts) + "\n", seen=now, full=full)
