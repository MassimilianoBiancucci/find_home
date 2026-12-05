"""The listing page lists suspected duplicates: another site's listing of the same home, never merged."""
from __future__ import annotations

SAMTRYGG_ID = "abcdefghij1234567890"


def _qasa(ext: str, desc: str, addr: str = "Exempelgatan, Exempelby") -> dict:
    return {"source": {"site_slug": "qasa", "external_id": ext, "method": "agent_browser"},
            "title": "Lägenhet - Exempelgatan", "address_raw": addr, "rent_sek": 12000, "size_m2": 40, "rooms_rok": 1,
            "lat": 59.3570, "lon": 17.9710, "description_excerpt": desc}


def _samtrygg(ext: str, addr: str = "Exempelgatan 12, Exempelby") -> dict:
    return {"source": {"site_slug": "samtrygg", "external_id": ext, "method": "script"},
            "title": "Exempelgatan 12", "address_raw": addr, "rent_sek": 12000, "size_m2": 40, "rooms_rok": 1,
            "lat": 59.3572, "lon": 17.9706, "description_excerpt": "Ljus etta."}


def _dups(client, sid: str) -> list[dict]:
    return client.get(f"/api/listings/{sid}").json()["suspected_duplicates"]


def test_a_qasa_ad_linking_to_samtrygg_and_a_same_facts_pair_are_suspected_not_merged(client):
    link = f"Hyr via Samtrygg: https://www.samtrygg.se/object/{SAMTRYGG_ID}/stockholm/exempelby/exempelgatan-12/1-rok"
    res = client.post("/api/ingest/listings", json={"listings": [
        _qasa("1500001", link), _samtrygg(SAMTRYGG_ID),
        _qasa("1500002", "Ljus etta.", "Provvägen, Exempelby"),
        _samtrygg("zyxwvutsrq0987654321", "Provvägen 3, Exempelby")]}).json()
    q1, s1, q2, s2 = (i["short_id"] for i in res["items"])
    assert [i["outcome"] for i in res["items"]] == ["created"] * 4          # the keys differ: nothing merged

    d = _dups(client, q1)
    assert [x["short_id"] for x in d] == [s1] and d[0]["signal"] == "link" and d[0]["sites"] == ["samtrygg"]
    assert _dups(client, s1)[0]["short_id"] == q1                          # found from the other side too

    d2 = _dups(client, q2)
    assert [x["short_id"] for x in d2] == [s2] and d2[0]["signal"] == "fields"
    assert d2[0]["reasons"][0] == "same street (one ad gives no number)"
    assert _dups(client, s2)[0]["short_id"] == q2


def test_two_flats_of_one_building_on_the_same_site_are_not_suspected(client):
    res = client.post("/api/ingest/listings", json={"listings": [
        _samtrygg("aaaaaaaaaa1111111111"), {**_samtrygg("bbbbbbbbbb2222222222"), "floor": 2}]}).json()
    assert all(_dups(client, i["short_id"]) == [] for i in res["items"])
