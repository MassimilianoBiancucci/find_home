"""Fictional listings for the Chat page tests (no database)."""
from __future__ import annotations

from datetime import date

from findhome.chat.context import pack_from_rows

SV = ("Ljus och fin lägenhet på tredje våningen med balkong. Hyran är 9 000 kr och el ingår inte. Vi söker en lugn "
      "hyresgäst som kan flytta in nu. Det finns tvättstuga i huset och närhet till tunnelbana.")
EN = ("Bright apartment on the third floor with a balcony. The rent is 9000 kr per month and electricity is not "
      "included. We are looking for a calm tenant who can move in from the first of the month.")


def listing(**kw) -> dict:
    base = {"id": "00000000-0000-0000-0000-000000000001", "short_id": "L-TEST", "listing_kind": "rent",
            "title": "2 rok, Exempelgatan 1", "description_excerpt": SV, "rooms_rok": 2, "size_m2": 48, "rent_sek": 9000,
            "contract_type": "second_hand", "contract_end": None, "available_from": date(2027, 1, 1),
            "pet_status": "unknown", "pet_source": None, "pet_evidence": None, "attributes": {},
            "origin_site": "qasa"}
    return {**base, **kw}


def pack(**kw):
    return pack_from_rows(listing(**kw), sources=[{"site_slug": "qasa", "url": "https://example.invalid/1",
                                                   "ad_status": "open", "status_checked_at": None}],
                          issues=[], score={"total": 0.8, "rejected_by": []})
