"""The Candidates search over every listing: each word, no case or accents, closed and rejected homes included
(fictional listings)."""
from __future__ import annotations

from test_refresh import _card, _ingest


def test_search_reads_every_listing(client):
    a, b, c = _ingest(client, {**_card("f1", 2), "address_raw": "Påhittade Vägen 1, Exempelby"},
                      {**_card("f2", 1), "address_raw": "Pahittagatan 2, Exempelby"},          # 1 room: rejected
                      {**_card("f3", 2), "address_raw": "Andra 100% gatan 3", "area": "Södra Exempel"})
    client.post(f"/api/listings/{a}/status", json={"status": "archived"})

    def found(q):
        return [i["short_id"] for i in client.get("/api/listings/search", params={"q": q}).json()["items"]]
    assert found("PAHITTA") == [b, a]                          # accents and case aside; the archived one last
    assert found("pahittade vag") == [a] and found("sodra") == [c]
    assert found(a.lower()) == [a]
    assert found("100%") == [c] and found("_") == [] and found(" ") == []
    row = client.get("/api/listings/search", params={"q": "sodra"}).json()["items"][0]
    assert row["ad_open"] is True and row["rent_sek"] == 12000 and "description_excerpt" not in row
