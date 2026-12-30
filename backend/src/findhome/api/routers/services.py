"""Your corrections of the nearby services (service_places.py): the house page's Exclude, Restore and Use this one.

GET    /api/services/exclusions                   every excluded place, and how many homes are still being updated
POST   /api/services/exclusions                   leave a place out for every home
DELETE /api/services/exclusions/{poi_id}          count it again
PUT    /api/listings/{id}/services/{set}          walk to this place instead of the nearest, for this home
DELETE /api/listings/{id}/services/{set}          back to the nearest

Each change is saved first. The home being viewed (`short_id`) is analysed and scored before the answer; the other
homes with the place within reach follow in the background. Local data only, no provider call.
"""
from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel

from findhome import service_places as sp
from findhome.api.routers.house import _listing_with_coords, house_payload
from findhome.api.state import bundle
from findhome.core.db import get_conn
from findhome.rescore import score_listings

router = APIRouter(prefix="/api", tags=["services"])


class ExcludeBody(BaseModel):
    poi_id: str
    short_id: str | None = None          # the home being viewed


class ChooseBody(BaseModel):
    poi_id: str


async def _refresh(conn, viewed: dict | None, concerned: list[Any]) -> dict[str, int]:
    """After a change: the viewed home now, the others in the background."""
    await conn.commit()                  # the correction stands whatever the analysis does
    others = [i for i in concerned if viewed is None or i != viewed["id"]]
    sp.queue_refresh(others)
    if viewed is not None:
        await house_payload(conn, bundle(), viewed)
        await score_listings(conn, [viewed["id"]])
    return {"updating": len(others)}


@router.get("/services/exclusions")
async def exclusions(conn=Depends(get_conn)):
    return {"items": await sp.excluded_places(conn, bundle()), "updating": sp.pending()}


@router.post("/services/exclusions")
async def exclude(body: ExcludeBody, conn=Depends(get_conn)):
    viewed = await _listing_with_coords(conn, body.short_id) if body.short_id else None
    place = sp.find_place(bundle(), body.poi_id)
    if place is None:
        raise HTTPException(404, "no such place among the services (stops cannot be excluded)")
    return await _refresh(conn, viewed, await sp.exclude(conn, place))


@router.delete("/services/exclusions/{poi_id}")
async def restore(poi_id: str, short_id: str | None = None, conn=Depends(get_conn)):
    viewed = await _listing_with_coords(conn, short_id) if short_id else None
    concerned = await sp.restore(conn, poi_id)
    if concerned is None:
        raise HTTPException(404, "this place is not excluded")
    return await _refresh(conn, viewed, concerned)


def _check_set(set_id: str) -> None:
    if set_id not in sp.service_sets(bundle()):
        raise HTTPException(422, f"set: one of {', '.join(sp.service_sets(bundle()))}")


@router.put("/listings/{short_id}/services/{set_id}")
async def choose(short_id: str, set_id: str, body: ChooseBody, conn=Depends(get_conn)):
    _check_set(set_id)
    L = await _listing_with_coords(conn, short_id)
    walk = (await house_payload(conn, bundle(), L))["walks"].get(set_id) or {}
    if body.poi_id not in {p["id"] for p in walk.get("nearby", [])}:
        raise HTTPException(422, "this place is not among the ones listed for this home")
    await sp.choose(conn, L["id"], set_id, body.poi_id)
    return await _refresh(conn, L, [])


@router.delete("/listings/{short_id}/services/{set_id}")
async def clear(short_id: str, set_id: str, conn=Depends(get_conn)):
    _check_set(set_id)
    L = await _listing_with_coords(conn, short_id)
    await sp.clear_choice(conn, L["id"], set_id)
    return await _refresh(conn, L, [])
