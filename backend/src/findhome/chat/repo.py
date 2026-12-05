"""SQL access for the Chat page: conversations, turns, alerts, message versions and listing overrides.

Tables: backend/migrations/026_chat.sql. Guide: guide/architecture/chat.md#storage.
"""
from __future__ import annotations

import uuid
from typing import Any

from psycopg.types.json import Jsonb

from findhome.db import repo as db_repo

TURN_COLUMNS = ("id, conversation_id, seq, function, user_text, controls, seen, full_prompt, cache_lost, agent_run_id, "
                "status, error, output, cost_usd, created_at, finished_at")


async def _one(conn, sql: str, params: tuple = ()) -> dict | None:
    return await (await conn.execute(sql, params)).fetchone()


async def _all(conn, sql: str, params: tuple = ()) -> list[dict]:
    return await (await conn.execute(sql, params)).fetchall()


# ── conversations ───────────────────────────────────────────
async def create_conversation(conn, listing_id) -> dict:
    return await _one(conn, "INSERT INTO chat_conversations (listing_id, session_id) VALUES (%s, %s) RETURNING *",
                      (listing_id, str(uuid.uuid4())))


async def conversations_for(conn, listing_id) -> list[dict]:
    """A listing's conversations, newest first, with their number of versions and turns."""
    return await _all(conn, """SELECT c.id, c.created_at, c.updated_at, c.sent_at, c.sent_version, c.cost_usd, c.model,
                                      (SELECT count(*) FROM chat_message_versions v WHERE v.conversation_id = c.id) AS versions,
                                      (SELECT count(*) FROM chat_turns t WHERE t.conversation_id = c.id) AS turns
                               FROM chat_conversations c WHERE c.listing_id = %s ORDER BY c.created_at DESC""",
                     (listing_id,))


async def get_conversation(conn, conversation_id: str) -> dict | None:
    try:
        uuid.UUID(str(conversation_id))
    except ValueError:
        return None
    return await _one(conn, """SELECT c.*, l.short_id FROM chat_conversations c JOIN listings l ON l.id = c.listing_id
                               WHERE c.id = %s""", (conversation_id,))


async def set_model(conn, conversation_id, model: str) -> None:
    await conn.execute("UPDATE chat_conversations SET model = %s, updated_at = now() WHERE id = %s",
                       (model, conversation_id))


# ── turns ───────────────────────────────────────────────────
async def turns(conn, conversation_id) -> list[dict]:
    """The turns in order, without their prompt text (GET /turns/{id}/prompt has it)."""
    return await _all(conn, f"SELECT {TURN_COLUMNS} FROM chat_turns WHERE conversation_id = %s ORDER BY seq",
                      (conversation_id,))


async def get_turn(conn, turn_id: str) -> dict | None:
    try:
        uuid.UUID(str(turn_id))
    except ValueError:
        return None
    return await _one(conn, "SELECT * FROM chat_turns WHERE id = %s", (turn_id,))


async def turn_by_run(conn, run_id: str) -> dict | None:
    return await _one(conn, "SELECT * FROM chat_turns WHERE agent_run_id = %s", (run_id,))


async def add_turn(conn, conversation_id, *, function: str, user_text: str | None, controls: dict, seen: dict,
                   full_prompt: bool, cache_lost: bool, prompt: str) -> dict:
    return await _one(conn, f"""INSERT INTO chat_turns (conversation_id, seq, function, user_text, controls, seen,
                                                       full_prompt, cache_lost, prompt)
                                VALUES (%s, (SELECT coalesce(max(seq), 0) + 1 FROM chat_turns WHERE conversation_id = %s),
                                        %s, %s, %s, %s, %s, %s, %s)
                                RETURNING {TURN_COLUMNS}""",
                      (conversation_id, conversation_id, function, user_text, Jsonb(controls), Jsonb(seen), full_prompt,
                       cache_lost, prompt))


async def set_turn_run(conn, turn_id, run_id: str) -> None:
    await conn.execute("UPDATE chat_turns SET agent_run_id = %s WHERE id = %s", (run_id, turn_id))


async def finish_turn(conn, turn_id, status: str, *, output: dict | None = None, cost: float | None = None,
                      error: str | None = None) -> None:
    """End a turn (ok or error) and add its cost to the conversation. A turn ends once: a second call is ignored."""
    row = await _one(conn, """UPDATE chat_turns SET status = %s, output = %s, cost_usd = %s, error = %s,
                                     finished_at = now()
                              WHERE id = %s AND status = 'running' RETURNING conversation_id""",
                     (status, Jsonb(output) if output is not None else None, cost, error, turn_id))
    if row:
        await conn.execute("UPDATE chat_conversations SET cost_usd = cost_usd + %s, updated_at = now() WHERE id = %s",
                           (cost or 0, row["conversation_id"]))


async def running_turn(conn, conversation_id) -> dict | None:
    return await _one(conn, f"SELECT {TURN_COLUMNS} FROM chat_turns WHERE conversation_id = %s AND status = 'running'",
                      (conversation_id,))


# ── alerts ──────────────────────────────────────────────────
async def alerts(conn, conversation_id) -> list[dict]:
    return await _all(conn, "SELECT * FROM chat_alerts WHERE conversation_id = %s ORDER BY position",
                      (conversation_id,))


async def replace_alerts(conn, conversation_id, turn_id, items: list[dict]) -> None:
    """The newest alerts turn wins: its alerts replace the conversation's."""
    await conn.execute("DELETE FROM chat_alerts WHERE conversation_id = %s", (conversation_id,))
    for i, a in enumerate(items):
        await conn.execute("""INSERT INTO chat_alerts (conversation_id, turn_id, position, kind, topic, text, evidence,
                                                       question, usual_question_id, selected)
                              VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s)""",
                           (conversation_id, turn_id, i, a["kind"], a.get("topic"), a["text"], a.get("evidence"),
                            a.get("question"), a.get("usual_question_id"), a["selected"]))


async def update_alert(conn, alert_id: str, *, selected: bool | None = None,
                       question_edit: str | None = None, clear_edit: bool = False) -> dict | None:
    try:
        uuid.UUID(str(alert_id))
    except ValueError:
        return None
    return await _one(conn, """UPDATE chat_alerts SET selected = coalesce(%s, selected),
                                      question_edit = CASE WHEN %s THEN NULL ELSE coalesce(%s, question_edit) END
                               WHERE id = %s RETURNING *""", (selected, clear_edit, question_edit, alert_id))


# ── message versions ────────────────────────────────────────
async def versions(conn, conversation_id) -> list[dict]:
    return await _all(conn, "SELECT * FROM chat_message_versions WHERE conversation_id = %s ORDER BY version",
                      (conversation_id,))


async def add_version(conn, conversation_id, turn_id, message: dict) -> int:
    row = await _one(conn, """INSERT INTO chat_message_versions (conversation_id, turn_id, version, language, body,
                                         translation, translation_language, placeholders, asked, note)
                              VALUES (%s, %s, (SELECT coalesce(max(version), 0) + 1 FROM chat_message_versions
                                               WHERE conversation_id = %s), %s, %s, %s, %s, %s, %s, %s)
                              RETURNING version""",
                     (conversation_id, turn_id, conversation_id, message.get("language") or "", message["body"],
                      message.get("translation"), message.get("translation_language"),
                      Jsonb(message.get("placeholders") or []), Jsonb(message.get("asked") or []), message.get("note")))
    return int(row["version"])


async def mark_sent(conn, conversation: dict, version: int) -> dict:
    """You sent version `version` yourself: the conversation records it and the listing's status becomes
    `contacted` (a status event with the note). The app never sends anything."""
    await conn.execute("UPDATE chat_conversations SET sent_at = now(), sent_version = %s, updated_at = now() "
                       "WHERE id = %s", (version, conversation["id"]))
    return await db_repo.set_status(conn, conversation["short_id"], "contacted", "user",
                                    f"message v{version} sent (chat)")


# ── listing overrides of contact.yaml sections ──────────────
async def get_overrides(conn, listing_id) -> dict[str, Any]:
    rows = await _all(conn, "SELECT path, value FROM listing_prompt_overrides WHERE listing_id = %s ORDER BY path",
                      (listing_id,))
    return {r["path"]: r["value"] for r in rows}


async def set_override(conn, listing_id, path: str, value: Any) -> None:
    await conn.execute("""INSERT INTO listing_prompt_overrides (listing_id, path, value) VALUES (%s, %s, %s)
                          ON CONFLICT (listing_id, path) DO UPDATE SET value = EXCLUDED.value, updated_at = now()""",
                       (listing_id, path, Jsonb(value)))


async def delete_override(conn, listing_id, path: str) -> bool:
    cur = await conn.execute("DELETE FROM listing_prompt_overrides WHERE listing_id = %s AND path = %s",
                             (listing_id, path))
    return cur.rowcount > 0
