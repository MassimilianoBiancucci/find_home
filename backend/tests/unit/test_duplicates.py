"""Suspected duplicates: the link signal, the field signal and what keeps two listings apart."""
from __future__ import annotations

from findhome.domain.duplicates import compare, link_tokens, rank, split_street

QASA = {"id": 1, "listing_kind": "rent", "address_norm": "exempelgatan", "size_m2": 40, "rent_sek": 12000,
        "rooms_rok": 1, "floor": 3, "lat": 59.3570, "lon": 17.9710, "available_from": "2027-01-14",
        "description_excerpt": "Hyr via Samtrygg: https://www.samtrygg.se/object/abcdefghij1234567890/stockholm/x/1-rok"
                               "?utm_source=blocket"}
SAMTRYGG = {"id": 2, "listing_kind": "rent", "address_norm": "exempelgatan 12", "size_m2": 40, "rent_sek": 12000,
            "rooms_rok": 1, "floor": 3, "lat": 59.3572, "lon": 17.9706, "available_from": "2027-01-14",
            "description_excerpt": "Ljus etta nära tunnelbanan."}


def test_split_street_and_link_tokens():
    assert split_street("exempelgatan 12b") == ("exempelgatan", "12b")
    assert split_street("torsten exempels gata") == ("torsten exempels gata", None)
    assert split_street(None) == (None, None)
    toks = link_tokens(QASA["description_excerpt"])
    assert "abcdefghij1234567890" in toks and "stockholm" not in toks and "blocket" not in toks


def test_a_link_in_the_ad_text_finds_the_other_listing_both_ways():
    s = compare(QASA, {"qasa"}, {"1500001"}, SAMTRYGG, {"samtrygg"}, {"abcdefghij1234567890"})
    assert s.signal == "link" and s.reasons[0] == "this ad's text links to it"
    back = compare(SAMTRYGG, {"samtrygg"}, {"abcdefghij1234567890"}, QASA, {"qasa"}, {"1500001"})
    assert back.signal == "link" and back.reasons[0] == "its ad text links to this one"


def test_same_street_without_a_number_size_and_rent_on_two_sites_is_a_field_suspect():
    plain = {**QASA, "description_excerpt": "Ljus etta."}
    s = compare(plain, {"qasa"}, set(), SAMTRYGG, {"samtrygg"}, set())
    assert s.signal == "fields"
    assert s.reasons[0] == "same street (one ad gives no number)" and "same move-in date" in s.reasons
    assert 0 < s.distance_m < 50


def test_what_keeps_two_listings_apart():
    plain = {**QASA, "description_excerpt": ""}
    assert compare(plain, {"qasa"}, set(), SAMTRYGG, {"qasa"}, set()) is None                      # same site
    assert compare(plain, {"qasa"}, set(), {**SAMTRYGG, "floor": 4}, {"samtrygg"}, set()) is None   # other floor
    assert compare(plain, {"qasa"}, set(), {**SAMTRYGG, "size_m2": 42}, {"samtrygg"}, set()) is None
    assert compare(plain, {"qasa"}, set(), {**SAMTRYGG, "rent_sek": 12600}, {"samtrygg"}, set()) is None
    assert compare(plain, {"qasa"}, set(), {**SAMTRYGG, "lat": 59.37}, {"samtrygg"}, set()) is None  # 1.4 km
    numbered = {**plain, "address_norm": "exempelgatan 14"}
    assert compare(numbered, {"qasa"}, set(), SAMTRYGG, {"samtrygg"}, set()) is None               # other number
    assert compare(plain, {"qasa"}, set(), {**SAMTRYGG, "listing_kind": "buy"}, {"samtrygg"}, set()) is None


def test_rank_puts_links_first_then_the_nearest():
    plain = {**QASA, "description_excerpt": ""}
    far = compare(plain, {"qasa"}, set(), {**SAMTRYGG, "id": 3, "lat": 59.3590}, {"homeq"}, set())
    near = compare(plain, {"qasa"}, set(), SAMTRYGG, {"samtrygg"}, set())
    link = compare(QASA, {"qasa"}, set(), {**SAMTRYGG, "id": 4, "lat": 59.3595}, {"samtrygg"}, {"abcdefghij1234567890"})
    assert [s.listing["id"] for s in rank([far, near, link])] == [4, 2, 3]
