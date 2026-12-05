"""The Chat page: conversations about one listing, their turns (agent runs of kind chat), alerts, message versions,
the resources a prompt is made of and the listing overrides of contact.yaml sections. Nothing here sends a message.
Guide: guide/architecture/chat.md#api."""
from __future__ import annotations

from typing import Any, Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, ConfigDict

from findhome.api.state import bundle
from findhome.chat import repo as chat_repo
from findhome.chat import service
from findhome.chat.prompts import system_prompt_file
from findhome.chat.sections import check_path, from_yaml, merge_sections, validate_contact
from findhome.config import writer
from findhome.config.loader import ConfigError
from findhome.config.store import get_store
from findhome.core.db import get_conn
from findhome.core.paths import repo_root
from findhome.db import repo

router = APIRouter(prefix="/api/chat", tags=["chat"])


class _Body(BaseModel):
    model_config = ConfigDict(extra="forbid")


class ConversationIn(_Body):
    listing: str


class Controls(_Body):
    language: str | None = None
    translation: str | None = None
    tone: str | None = None
    tone_text: str | None = None
    length: str | None = None
    model: Literal["haiku", "sonnet", "opus"] | None = None


class TurnIn(_Body):
    function: Literal["alerts", "message", "refine"]
    controls: Controls | None = None
    text: str | None = None


class AlertPatch(_Body):
    selected: bool | None = None
    question_edit: str | None = None


class SentIn(_Body):
    version: int


class OverrideIn(_Body):
    """The section's new value, as JSON (`value`) or as the YAML text of the page's editor (`yaml`)."""
    value: Any = None
    yaml: str | None = None


def _raise(exc: service.ChatError):
    raise HTTPException(exc.status, str(exc)) from exc


@router.get("/functions")
async def functions():
    """The function registry; a later function is a new entry here, one template and one result component."""
    return {"items": service.FUNCTIONS}


@router.get("/conversations")
async def conversations(listing: str, conn=Depends(get_conn)):
    L = await repo.get_listing(conn, listing)
    return {"short_id": L["short_id"], "items": await chat_repo.conversations_for(conn, L["id"])}


@router.post("/conversations")
async def create(body: ConversationIn, conn=Depends(get_conn)):
    """New chat: a new conversation with its own Claude session id."""
    L = await repo.get_listing(conn, body.listing)
    conv = await chat_repo.create_conversation(conn, L["id"])
    return await service.conversation_view(conn, str(conv["id"]))


@router.get("/conversations/{conversation_id}")
async def conversation(conversation_id: str, conn=Depends(get_conn)):
    try:
        return await service.conversation_view(conn, conversation_id)
    except service.ChatError as exc:
        _raise(exc)


@router.post("/conversations/{conversation_id}/turns", status_code=202)
async def turn(conversation_id: str, body: TurnIn, conn=Depends(get_conn)):
    """Render the prompt and start the turn; the page polls the conversation until the turn leaves `running`."""
    try:
        return await service.start_turn(conn, bundle(), conversation_id, body.function,
                                        body.controls.model_dump(exclude_none=True) if body.controls else None,
                                        body.text)
    except service.ChatError as exc:
        _raise(exc)


@router.get("/turns/{turn_id}/prompt")
async def prompt(turn_id: str, conn=Depends(get_conn)):
    """Open prompt: the exact text the turn sent, and the system prompt file every turn uses."""
    t = await chat_repo.get_turn(conn, turn_id)
    if t is None:
        raise HTTPException(404, "no such turn")
    sp = system_prompt_file()
    return {"id": str(t["id"]), "function": t["function"], "full_prompt": t["full_prompt"], "prompt": t["prompt"],
            "system_prompt_file": str(sp.relative_to(repo_root())), "system_prompt": sp.read_text(encoding="utf-8"),
            "agent_run_id": t["agent_run_id"]}


@router.patch("/alerts/{alert_id}")
async def alert(alert_id: str, body: AlertPatch, conn=Depends(get_conn)):
    edit = body.question_edit
    row = await chat_repo.update_alert(conn, alert_id, selected=body.selected,
                                       question_edit=edit.strip() if edit and edit.strip() else None,
                                       clear_edit=edit is not None and not edit.strip())
    if row is None:
        raise HTTPException(404, "no such alert")
    return row


@router.post("/conversations/{conversation_id}/sent")
async def sent(conversation_id: str, body: SentIn, conn=Depends(get_conn)):
    """Mark as sent: you sent this version yourself; the listing's status becomes `contacted`."""
    conv = await chat_repo.get_conversation(conn, conversation_id)
    if conv is None:
        raise HTTPException(404, "no such conversation")
    if body.version not in {v["version"] for v in await chat_repo.versions(conn, conv["id"])}:
        raise HTTPException(422, f"no message version {body.version}")
    status = await chat_repo.mark_sent(conn, conv, body.version)
    return {**await service.conversation_view(conn, conversation_id), "status_change": status}


@router.get("/listings/{short_id}/resources")
async def resources(short_id: str, conn=Depends(get_conn)):
    return await service.resources_view(conn, bundle(), short_id)


@router.put("/listings/{short_id}/overrides/{path:path}")
async def put_override(short_id: str, path: str, body: OverrideIn, conn=Depends(get_conn)):
    """A section changed for this listing only. The merged contact.yaml must still be valid."""
    try:
        check_path(path)
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    L = await repo.get_listing(conn, short_id)
    try:
        value = from_yaml(body.yaml) if body.yaml is not None else body.value
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    overrides = {**await chat_repo.get_overrides(conn, L["id"]), path: value}
    errors = validate_contact(merge_sections(service.contact_raw(bundle()), overrides), bundle())
    if errors:
        raise ConfigError(errors)                    # 422 {detail, errors}, like a refused config edit
    await chat_repo.set_override(conn, L["id"], path, value)
    return await service.resources_view(conn, bundle(), short_id)


@router.delete("/listings/{short_id}/overrides/{path:path}")
async def reset_override(short_id: str, path: str, conn=Depends(get_conn)):
    """Reset: the section is read from contact.yaml again."""
    L = await repo.get_listing(conn, short_id)
    await chat_repo.delete_override(conn, L["id"], path)
    return await service.resources_view(conn, bundle(), short_id)


@router.post("/listings/{short_id}/overrides/{path:path}/apply")
async def apply_override(short_id: str, path: str, conn=Depends(get_conn)):
    """Apply permanently: write the override into config/contact.yaml (validated, comments kept, hot reload), then
    delete it. A refused write keeps the override."""
    L = await repo.get_listing(conn, short_id)
    overrides = await chat_repo.get_overrides(conn, L["id"])
    if path not in overrides:
        raise HTTPException(404, f"no override at '{path}' for {L['short_id']}")
    store = get_store()
    try:                                             # a refused write (ConfigError) is a 422 and keeps the override
        writer.apply_ops("contact", [{"op": "add", "path": "/" + path, "value": overrides[path]}], store.cdir, store.sdir)
    except (KeyError, ValueError) as exc:
        raise HTTPException(422, f"contact.yaml: {exc}") from exc
    store.reload()
    await chat_repo.delete_override(conn, L["id"], path)
    return await service.resources_view(conn, bundle(), short_id)
