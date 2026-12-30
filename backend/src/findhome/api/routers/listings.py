"""Listings: list with scores, detail, lifecycle status and feedback."""
from __future__ import annotations

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query

from findhome.api.state import bundle
from findhome.core.db import get_conn
from findhome.db import repo
from findhome.domain import value_scale as vs
from findhome.domain.building import building_age
from findhome.domain.feedback_guess import auto_tags as feedback_auto_tags
from findhome.domain.feedback_guess import decided as feedback_decided
from findhome.domain.models import FeedbackIn, PetIn, StatusChange
from findhome.domain.move_in import is_now
from findhome.geo.store import load_zones, zone_at
from findhome.rescore import score_quietly

router = APIRouter(prefix="/api/listings", tags=["listings"])


def _with_zone(rows: list[dict]) -> list[dict]:
    """Each listing with the zone its coordinates fall in (zone_id / zone_name; None outside every zone)."""
    zones = load_zones()
    for r in rows:
        z = zone_at(zones, r.get("lat"), r.get("lon"))
        r["zone_id"], r["zone_name"] = (z.id, z.name) if z else (None, None)
    return rows


@router.get("")
async def list_listings(status: str | None = None, kind: str | None = None, q: str | None = None,
                        include_rejected: bool = True, limit: int = Query(200, le=5000), since: str | None = None,
                        origin: str | None = None, site: str | None = None, scan_run: str | None = None,
                        closed: Literal["exclude", "include", "only"] = "exclude", move_in_misses: bool = False,
                        conn=Depends(get_conn)):
    """`closed`: listings none of whose sources is open (applications closed, let, removed, not found) are hidden by
    default; `include` shows them too, `only` shows just them. `move_in_misses`: with include_rejected false, also
    the homes rejected only by the move-in window (move_in_to, move_in_from_slack)."""
    from findhome.jobs.subset import stale_days

    b = bundle()
    rows = await repo.list_listings(conn, b.config_hash, status, kind, q, include_rejected, limit, since,
                                    origin, site, scan_run, closed, stale_days(), move_in_misses)
    # your latest feedback (feedback_last) or, without one, the guess of it and the auto tags (the Feedback column)
    examples = await repo.feedback_examples(conn, b.config_hash) if any(not r["feedback_last"] for r in rows) else []
    for r in rows:
        sc = {"total": r.get("score"), "breakdown": r.get("breakdown")}
        r["feedback_guess"] = None if r["feedback_last"] else await repo.feedback_guess(
            conn, r, sc, b.config_hash, b.tags.auto_tags, examples)
        # the tags the home's own facts tick (tags.yaml auto_tags), shown apart from the guessed ones
        r["feedback_auto_tags"] = [] if r["feedback_last"] else feedback_auto_tags(b.tags.auto_tags, r, sc)
    # stale_after_days: how long a confirmed ad status is trusted (the clock on a row: agent.yaml ad_status)
    return {"config_hash": bundle().config_hash, "stale_after_days": stale_days(), "items": _with_zone(rows)}


@router.get("/search")
async def search(q: str, limit: int = Query(200, le=1000), conn=Depends(get_conn)):
    """Search as you type over every listing, rejected and closed ones included (the Candidates search bar shows the
    ones its filters hide). Light rows, asked on every change of the text."""
    return {"items": await repo.search_listings(conn, bundle().config_hash, q, limit)}


@router.get("/scale")
async def scale(kind: str = "rent", conn=Depends(get_conn)):
    """Values of the listings still in the running (scored, not rejected) and your targets, to colour rent, size,
    rooms and rent per m² by percentile and target."""
    b = bundle()
    rows = await repo.list_listings(conn, b.config_hash, None, kind, None, True, 1000, None, closed="exclude")
    return vs.value_scale(rows, b.profile.kinds.get(kind))


@router.get("/exists")
async def exists(site: str, ref: str, conn=Depends(get_conn)):
    row = await repo.source_exists(conn, site, ref)
    return {"exists": row is not None, **(row or {})}


@router.get("/{short_id}")
async def detail(short_id: str, conn=Depends(get_conn)):
    b = bundle()
    L = await repo.get_listing(conn, short_id)
    L["building_age"] = building_age(L.get("build_year"))           # computed, never stored (domain/building.py)
    L["move_in_now"] = is_now(L)                                    # computed, never stored (domain/move_in.py)
    score = await (await conn.execute("SELECT total, rejected_by, breakdown, computed_at FROM scores "
                                      "WHERE listing_id = %s AND config_hash = %s", (L["id"], b.config_hash))).fetchone()
    _with_zone([L])
    from findhome.domain.issues import listing_issues

    tr = await (await conn.execute(f"SELECT {repo.LAST_READ_TRANSLATED_SQL} AS t FROM listings l WHERE l.id = %s",
                                   (L["id"],))).fetchone()
    return {
        "issues": [i.as_dict() for i in listing_issues({**L, "last_read_translated": tr["t"]})],
        "listing": L, "score": score, "score_stale": score is None,
        "commute": await repo.commute_for(conn, L["id"], b.config_hash),
        "feedback": await repo.feedback_for(conn, L["id"]),
        "evaluations": await repo.evaluations_for(conn, L["id"], 5),
        "sources": await repo.listing_sources(conn, L["id"]),
        "events": await repo.status_events(conn, L["id"]),
        "ad_status_events": await repo.source_status_events(conn, L["id"]),
        "suspected_duplicates": await repo.suspected_duplicates(conn, L),
        "feedback_guess": await repo.feedback_guess(conn, L, score, b.config_hash, b.tags.auto_tags, all_tags=True),
        "feedback_auto_tags": feedback_auto_tags(b.tags.auto_tags, L, score),
        # what the home's facts decide (True: ticked, False: ruled out): the Feedback card orders its chips by it
        "feedback_decided": feedback_decided(b.tags.auto_tags, L, score),
    }


@router.post("/{short_id}/status")
async def set_status(short_id: str, body: StatusChange, conn=Depends(get_conn)):
    b = bundle()
    L = await repo.get_listing(conn, short_id)
    allowed = b.tags.statuses_for(L["listing_kind"])
    if body.status not in allowed:
        raise HTTPException(422, f"status must be one of {allowed}")
    return await repo.set_status(conn, short_id, body.status, body.actor, body.note)


@router.delete("/{short_id}/feedback/{feedback_id}")
async def delete_feedback(short_id: str, feedback_id: str, conn=Depends(get_conn)):
    if not await repo.delete_feedback(conn, short_id, feedback_id):
        raise HTTPException(404, f"no feedback {feedback_id} on {short_id}")
    return {"ok": True}


@router.post("/{short_id}/feedback")
async def feedback(short_id: str, body: FeedbackIn, conn=Depends(get_conn)):
    known = bundle().tags.all_tags()
    unknown = [t for t in body.tags if t not in known]
    if unknown:
        raise HTTPException(422, f"unknown tags {unknown}; add them to config/tags.yaml")
    res = await repo.add_feedback(conn, short_id, body)
    if "no_pets" in body.tags:                       # a pet no is a hard filter: score it again at once
        await score_quietly(conn, [(await repo.get_listing(conn, short_id))["id"]], f"feedback on {short_id}")
    return res


@router.post("/{short_id}/pet")
async def set_pet(short_id: str, body: PetIn, conn=Depends(get_conn)):
    """Your answer on the pet policy: overrides the agent, the site and the keyword rules."""
    L = await repo.get_listing(conn, short_id)
    if body.status == "unknown":       # "I don't know": clear your answer, let the other sources decide again
        await conn.execute("UPDATE listings SET pet_status = 'unknown', pet_evidence = NULL, pet_source = NULL "
                           "WHERE id = %s AND pet_source = 'user'", (L["id"],))
        await score_quietly(conn, [L["id"]], f"pet answer on {short_id}")
        return {"short_id": short_id, "cleared": True}
    res = await repo.set_pet(conn, L["id"], body.status, body.note or "your answer", "user")
    if res and res.get("after"):                     # the pet status decides a hard filter: score it again
        await score_quietly(conn, [L["id"]], f"pet answer on {short_id}")
    return {"short_id": short_id, **(res or {})}
