"""The Chat page's functions: start a turn, store what it returned, and the views the page reads.

A turn is an agent run of kind `chat` (agentrun/launcher.py `start_turn`): the first turn of a conversation creates
its Claude session, later turns resume it. The launcher calls `on_chat_finished` whenever such a run ends (exit,
error, timeout, cancel, watchdog). Guide: guide/architecture/chat.md.
"""
from __future__ import annotations

from typing import Any

from findhome.agentrun import launcher
from findhome.chat import repo
from findhome.chat.context import build_pack, render_pack, render_parts
from findhome.chat.prompts import TEMPLATES, language_name, prompts_dir, render, system_prompt_file
from findhome.chat.schemas import FILES, combined_json, default_selected, validate
from findhome.chat.sections import questions_for, sections_view
from findhome.config.loader import _jsonable
from findhome.core.paths import repo_root
from findhome.db import runs_repo

FUNCTIONS = [
    {"key": "intro", "label": "Simple message", "help": "chat.fn.intro", "schema": "message",
     "description": "A short first message: who you are, that you are interested, and that you would gladly come "
                    "and see the home if the landlord is interested. It asks nothing. Tune it afterwards in the chat box."},
    {"key": "alerts", "label": "Find what to ask", "help": "chat.fn.alerts", "schema": "alerts",
     "description": "A checklist from everything the app knows about the listing: missing information, ambiguities, "
                    "contradictions, red flags, and your usual questions the ad already answers."},
    {"key": "questions", "label": "Questions", "help": "chat.fn.questions", "schema": "message",
     "description": "A short follow-up that asks only the alerts you ticked and your usual questions, without "
                    "presenting you again. Paste the landlord's reply in the chat box to answer it."},
    {"key": "message", "label": "Full message", "help": "chat.fn.message", "schema": "message",
     "description": "A first message with everything: your presentation, the alerts you ticked and your usual "
                    "questions. Tune it afterwards in the chat box."},
]
TURN_FUNCTIONS = ("alerts", "intro", "questions", "message", "refine")
WRITES = ("intro", "questions", "message")           # the functions that write a new message
CONTROL_KEYS = ("language", "translation", "tone", "tone_text", "length", "model", "mention_pets", "pitch")
PETS = {True: "mention them: from the pet details, only what is known; when the pet status is not settled as "
              "allowed, ask clearly whether the pets are OK",
        False: "leave them out: do not mention the pets or any animal, and do not ask about pets (the tenant "
               "raises them later)"}
# the simple message's aim (intro.md); no number or detail about the commute: the landlord can check it
PITCH = {True: "best tenant: the landlord should want this tenant, and gets there from the facts alone: the job, who "
               "moves in, calm, tidy, non-smoker. Say in one short, natural sentence that the home is very well placed "
               "for their work, naming the work area when it is known; no minutes, distances or lines. Like one real "
               "thing of the home. Leave out the home's drawbacks, doubts, compromises, the search itself, what the "
               "tenant requires of a home, their budget, where they live now and why they move",
         False: "standard: a presentation and the interest, nothing more"}


class ChatError(Exception):
    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status


def contact_raw(bundle) -> dict[str, Any]:
    return _jsonable(bundle.raw.get("contact") or {})


def resolve_controls(defaults: dict[str, Any], given: dict[str, Any] | None, function: str) -> dict[str, Any]:
    """The turn's controls: what the page sent, else contact.yaml `defaults` (a refine turn uses the message model)."""
    given = {k: v for k, v in (given or {}).items() if k in CONTROL_KEYS and v not in (None, "")}
    models = defaults.get("model") or {}
    out = {"language": defaults.get("language") or "ad", "translation": defaults.get("translation"),
           "tone": defaults.get("tone"), "tone_text": "", "length": defaults.get("length"),
           "model": models.get("alerts" if function == "alerts" else "message") or "sonnet",
           "mention_pets": bool(defaults.get("mention_pets", False)),
           "pitch": bool(defaults.get("pitch", False))}
    out.update(given)
    out["mention_pets"], out["pitch"] = bool(out["mention_pets"]), bool(out["pitch"])
    if out["tone"] not in (defaults.get("tones") or {}):
        raise ChatError(422, f"tone '{out['tone']}' is not in contact.yaml defaults.tones")
    if out["length"] not in (defaults.get("lengths") or {}):
        raise ChatError(422, f"length '{out['length']}' is not in contact.yaml defaults.lengths")
    if out["model"] not in ("haiku", "sonnet", "opus"):
        raise ChatError(422, "model must be haiku, sonnet or opus")
    return out


def describe_controls(c: dict[str, Any], defaults: dict[str, Any], pack, site_note: dict | None) -> dict[str, str]:
    """The controls as the template states them."""
    lo, hi = (defaults.get("lengths") or {})[c["length"]]
    cap = (site_note or {}).get("max_chars")
    tone = f"{c['tone']}: {(defaults.get('tones') or {})[c['tone']]}"
    return {
        "language": language_name(c["language"], pack.language),
        "translation": language_name(c["translation"], pack.language) if c.get("translation") else "none",
        "tone": tone + (f" Also: {c['tone_text'].strip()}" if (c.get("tone_text") or "").strip() else ""),
        "length": f"{c['length']}, {lo} to {hi} words" + (f", at most {cap} characters" if cap else ""),
        "channel": (site_note or {}).get("channel") or "not given",
        "pets": PETS[bool(c.get("mention_pets"))],
        "pitch": PITCH[bool(c.get("pitch"))],
    }


def _changes(prev: dict[str, str] | None, now: dict[str, str]) -> list[str]:
    if not prev:
        return []
    prev = {"pitch": PITCH[False], **prev}                # a turn from before the pitch existed wrote the standard one
    return [f"{k}: {now[k]} (was {prev.get(k)})" for k in ("language", "translation", "tone", "length", "pets", "pitch")
            if k in prev and now[k] != prev[k]]


async def start_turn(conn, bundle, conversation_id: str, function: str, controls: dict | None,
                     text: str | None) -> dict[str, Any]:
    conv = await repo.get_conversation(conn, conversation_id)
    if conv is None:
        raise ChatError(404, "no such conversation")
    if function not in TURN_FUNCTIONS:
        raise ChatError(422, f"function must be one of {', '.join(TURN_FUNCTIONS)}")
    if await repo.running_turn(conn, conv["id"]):
        raise ChatError(409, "a turn of this conversation is still running")
    previous = await repo.turns(conn, conv["id"])
    if function == "refine" and not await repo.versions(conn, conv["id"]):
        raise ChatError(409, "write the message first")
    pack = await build_pack(conn, bundle, conv["short_id"])
    effective = contact_raw(bundle)
    defaults = effective.get("defaults") or {}
    questions = questions_for(effective, pack)
    asks = function in ("message", "questions")
    alerts = [a for a in await repo.alerts(conn, conv["id"]) if a["selected"]] if asks else []
    c = resolve_controls(defaults, controls, function)
    site_note = (effective.get("sites") or {}).get(pack.origin_site or "")
    described = describe_controls(c, defaults, pack, site_note)
    # the session exists once a turn's CLI started it; it holds what the newest successful turn sent
    resume = any(t["status"] == "ok" or (t["output"] or {}).get("session_started") for t in previous)
    ok = [t for t in previous if t["status"] == "ok"]
    seen = (ok[-1]["seen"] if ok else {}) if resume else {}
    last_msg = next((t for t in reversed(ok) if t["function"] in (*WRITES, "refine")), None)
    changes = _changes((last_msg or {}).get("controls", {}).get("described"), described) if function == "refine" else []
    rendered = render(function, pack=pack, effective=effective, questions=questions, alerts=alerts,
                      controls=described, changes=changes, user_text=text, seen=seen,
                      mention_pets=c["mention_pets"])
    cache_lost = bool(resume and conv.get("model") and conv["model"] != c["model"])
    turn = await repo.add_turn(conn, conv["id"], function=function, user_text=(text or "").strip() or None,
                               controls={**c, "described": described}, seen=rendered.seen, full_prompt=rendered.full,
                               cache_lost=cache_lost, prompt=rendered.prompt)
    await repo.set_model(conn, conv["id"], c["model"])
    await conn.commit()                              # the turn exists before its run
    try:
        run = await launcher.start_turn(bundle, conversation_id=str(conv["id"]), turn_id=str(turn["id"]),
                                        session_id=str(conv["session_id"]), resume=resume, prompt=rendered.prompt,
                                        model=c["model"], system_prompt_file=system_prompt_file(),
                                        json_schema=combined_json())
    except launcher.AgentRunError as exc:
        await repo.finish_turn(conn, turn["id"], "error", error=str(exc))
        await conn.commit()
        raise ChatError(409 if "already running" in str(exc) else 503, str(exc)) from exc
    await repo.set_turn_run(conn, turn["id"], run["id"])
    await conn.commit()
    return {**turn, "agent_run_id": run["id"], "resume": resume}


def _first_error(result: dict | None, status: str) -> str:
    if not result:
        return f"the run ended ({status}) without a result"
    errs = result.get("errors") or []
    text = (errs[0] if errs else None) or result.get("result") or f"the run ended ({status})"
    return str(text).strip().splitlines()[0][:400] if str(text).strip() else f"the run ended ({status})"


async def on_chat_finished(conn, run_id: str, status: str, result: dict | None) -> None:
    """Store a finished turn: the alerts (replacing the conversation's), or a new message version; else the error,
    with the raw result text kept for the page. Called by the launcher for every way a chat run ends."""
    run = await runs_repo.get_agent_run(conn, run_id) or {}
    turn = await repo.turn_by_run(conn, run_id)
    if turn is None and (run.get("params") or {}).get("turn"):
        turn = await repo.get_turn(conn, run["params"]["turn"])
        if turn is not None:
            await repo.set_turn_run(conn, turn["id"], run_id)
    if turn is None or turn["status"] != "running":
        return
    cost = (result or {}).get("total_cost_usd")
    cost = float(cost) if cost is not None else (float(run["cost_usd"]) if run.get("cost_usd") is not None else None)
    structured = (result or {}).get("structured_output")
    if status == "ok" and result and not result.get("is_error"):
        part, errors = validate(turn["function"], structured)
        if part is not None:
            if turn["function"] == "alerts":
                await repo.replace_alerts(conn, turn["conversation_id"], turn["id"],
                                          [{**a, "selected": default_selected(a["kind"])} for a in part["alerts"]])
            else:
                await repo.add_version(conn, turn["conversation_id"], turn["id"], part)
            await repo.finish_turn(conn, turn["id"], "ok", output=structured, cost=cost)
            return
        error = "the output does not fit the schema: " + "; ".join(errors)
    else:
        error = _first_error(result, status)
    await repo.finish_turn(conn, turn["id"], "error", cost=cost, error=error,
                           output={"raw": (result or {}).get("result"), "structured_output": structured,
                                   "session_started": bool((result or {}).get("session_id"))})


# ── views ───────────────────────────────────────────────────
def version_kinds(versions: list[dict], turns: list[dict]) -> list[dict]:
    """Each version with `kind`, the function that wrote it (intro, questions, message); a change keeps the kind of
    the version it changed."""
    fn = {t["id"]: t["function"] for t in turns}
    out, last = [], "message"
    for v in versions:
        f = fn.get(v["turn_id"], "message")
        last = last if f == "refine" else f
        out.append({**v, "kind": last})
    return out


async def conversation_view(conn, conversation_id: str) -> dict[str, Any]:
    conv = await repo.get_conversation(conn, conversation_id)
    if conv is None:
        raise ChatError(404, "no such conversation")
    turns = await repo.turns(conn, conv["id"])
    return {**conv, "turns": turns, "alerts": await repo.alerts(conn, conv["id"]),
            "versions": version_kinds(await repo.versions(conn, conv["id"]), turns),
            "running": next((t for t in turns if t["status"] == "running"), None)}


async def resources_view(conn, bundle, short_id: str) -> dict[str, Any]:
    """What a prompt is made of for this listing: your sections (contact.yaml), the context pack (read-only, each
    part with its source), your usual questions with the keep / skip decision, and the template files."""
    from findhome.db import repo as db_repo

    L = await db_repo.get_listing(conn, short_id)
    pack = await build_pack(conn, bundle, short_id)
    contact = contact_raw(bundle)
    root = repo_root()
    files = [{"name": n, "path": str((prompts_dir() / n).relative_to(root))}
             for n in ("system.md", *TEMPLATES.values(), *FILES.values())]
    return {
        "short_id": L["short_id"], "listing_id": str(L["id"]), "contact_file": "config/contact.yaml",
        "sections": sections_view(contact, pack.origin_site),
        "defaults": contact.get("defaults") or {},
        "questions": questions_for(contact, pack),
        "pack": {**pack.as_dict(), "rendered": render_pack(pack), "parts": render_parts(pack)},
        "templates": files,
    }
