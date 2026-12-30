"""The details job's missing list and the agent's floor plan field (jobs/details.py), on fictional listing rows."""
from __future__ import annotations

import pytest

from findhome.jobs import details
from findhome.jobs.service import JobError

ROW = {"available_from": "2027-01-01", "photo_urls": ["https://img.invalid/a.jpg"],
       "floorplan_urls": ["https://img.invalid/p.png"], "description_excerpt": "Påhittad.", "has_balcony": True,
       "furnished": False, "build_year": 1954, "attributes": {"address_parts": {"street": "Exempelgatan", "number": "12"}}}


def test_a_complete_row_misses_nothing():
    assert details.missing_in(ROW) == []


def test_a_home_available_now_does_not_miss_its_move_in():
    attrs = ROW["attributes"]
    assert details.missing_in({**ROW, "available_from": None}) == ["available_from"]
    assert details.missing_in({**ROW, "available_from": None, "attributes": {**attrs, "move_in_raw": "Nu"}}) == []
    vague = {**attrs, "move_in_raw": "enligt överenskommelse"}
    assert details.missing_in({**ROW, "available_from": None, "attributes": vague}) == ["available_from"]


def test_no_floor_plan_is_missing_unless_the_ad_says_it_has_none():
    assert details.missing_in({**ROW, "floorplan_urls": []}) == ["floorplan_urls"]
    classified = {**ROW, "floorplan_urls": [], "attributes": {"floorplans": [{"url": "https://x.invalid/p", "kind": "pdf"}]}}
    assert details.missing_in(classified) == []
    for text in ("Ljus tvåa.\nPlanritning saknas, visning kommer att hållas.", "Lägenheten saknar planritning.",
                 "Det finns ingen planritning.", "Sorry, no floor plan yet."):
        assert details.missing_in({**ROW, "floorplan_urls": [], "description_excerpt": text}) == [], text
    # a plan the ad mentions, or the layout ("planlösning"), is still to be found
    for text in ("Planritning bifogat.", "På planritningen ser du rummen.", "Öppen planlösning, ingen balkong."):
        assert details.missing_in({**ROW, "floorplan_urls": [], "description_excerpt": text}) == ["floorplan_urls"]


def test_the_agent_gives_floor_plans_as_urls():
    assert details._coerce("floorplan_urls", "urls", "https://img.invalid/p.png") == ["https://img.invalid/p.png"]
    assert details._coerce("floorplan_urls", "urls", ["https://a.invalid/p.pdf", "https://a.invalid/p.pdf"]) == \
        ["https://a.invalid/p.pdf"]
    for bad in ([], ["planritning.png"], ["https://a.invalid/x y"], {"url": "https://a.invalid"},
                [f"https://a.invalid/{i}.png" for i in range(details.MAX_AGENT_PLANS + 1)]):
        with pytest.raises(JobError):
            details._coerce("floorplan_urls", "urls", bad)


@pytest.mark.asyncio
async def test_a_submitted_floor_plan_is_stored_with_its_kind(monkeypatch):
    seen = {}

    async def one(conn, sql, params):
        return {"id": 1, "listing_id": "lid", "state": "leased", "before": None, "after": None}

    async def apply(conn, listing_id, cols, attrs, pet=None):
        seen.update(cols=cols, attrs=attrs)
        return {}, {"floorplan_urls": cols["floorplan_urls"]}

    async def nothing(*a, **k):
        return []

    for name, fn in (("_one", one), ("apply_fields", apply), ("missing_of", nothing), ("_record", nothing),
                     ("mark_item_usage", nothing), ("_refresh", nothing)):
        monkeypatch.setattr(details, name, fn)
    urls = ["https://img.invalid/plan.png", "https://docs.invalid/ritning.pdf"]
    res = await details.submit_details(None, "run", "l-test", {"floorplan_urls": urls},
                                       {"floorplan_urls": "Visa planritning"})
    assert res["changed"] == ["floorplan_urls"] and seen["cols"] == {"floorplan_urls": urls}
    assert seen["attrs"]["floorplans"] == [{"url": urls[0], "kind": "image"}, {"url": urls[1], "kind": "pdf"}]
    assert seen["attrs"]["details_evidence"] == {"floorplan_urls": "Visa planritning"}
    with pytest.raises(JobError, match="quote"):
        await details.submit_details(None, "run", "l-test", {"floorplan_urls": urls}, {})


def test_a_missing_build_year_is_looked_for_and_recorded_only_as_a_year():
    assert details.missing_in({**ROW, "build_year": None}) == ["build_year"]
    assert details.AGENT_FIELDS["build_year"] == "year"
    assert details._coerce("build_year", "year", "1954") == 1954
    for bad in (1700, 9999):
        with pytest.raises(JobError):
            details._coerce("build_year", "year", bad)
