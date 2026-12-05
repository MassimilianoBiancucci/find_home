"""Saved feedback: each Save adds a snapshot; one can be deleted from the history."""
from __future__ import annotations


def _listing(ext: str) -> dict:
    return {"source": {"site_slug": "bostadsformedlingen", "external_id": ext, "method": "script"},
            "title": "2 rum · Exempelgatan 1", "address_raw": f"Exempelgatan {ext[-1]}, Exempelby", "rent_sek": 9100}


def test_each_save_is_a_snapshot_and_one_can_be_deleted(client):
    a, b = (i["short_id"] for i in client.post("/api/ingest/listings", json={"listings": [
        _listing("910001"), _listing("910002")]}).json()["items"])
    client.post(f"/api/listings/{a}/feedback", json={"polarity": "dislike", "tags": ["too_small"]})
    client.post(f"/api/listings/{a}/feedback", json={"polarity": "like", "tags": ["bright", "unfurnished"]})
    fb = client.get(f"/api/listings/{a}").json()["feedback"]
    assert [f["polarity"] for f in fb] == ["like", "dislike"] and all(f["id"] for f in fb)   # newest first

    assert client.delete(f"/api/listings/{b}/feedback/{fb[0]['id']}").status_code == 404     # not that listing's
    assert client.delete(f"/api/listings/{a}/feedback/{fb[0]['id']}").status_code == 200
    left = client.get(f"/api/listings/{a}").json()["feedback"]
    assert [f["polarity"] for f in left] == ["dislike"]
    assert client.delete(f"/api/listings/{a}/feedback/{fb[0]['id']}").status_code == 404     # already gone
