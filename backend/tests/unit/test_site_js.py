"""The browser scripts (extract.js, detail_extract.js, status_check.js) on fictional pages in jsdom, through tests/site_js.cjs.
Skipped when node or the frontend's jsdom is not installed."""
from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parents[3]
TESTS = REPO / "backend" / "tests"
NODE_MODULES = REPO / "frontend" / "node_modules"

pytestmark = pytest.mark.skipif(not shutil.which("node") or not (NODE_MODULES / "jsdom").exists(),
                                reason="needs node and frontend/node_modules/jsdom")


def run(script: str, page: str | Path, url: str, mode: str = "") -> dict:
    out = subprocess.run(["node", str(TESTS / "site_js.cjs"), str(REPO / "sites" / script), str(TESTS / "fixtures" / page),
                          url, mode], capture_output=True, text=True, check=True, timeout=60,
                         env={**os.environ, "NODE_PATH": str(NODE_MODULES)})
    return json.loads(out.stdout)


def test_samtrygg_search_page_counter_and_paging():
    r = run("samtrygg/extract.js", "samtrygg/search_page.html",
            "https://www.samtrygg.se/RentalObject/NewSearch?place=Stockholm&sort=newest&page=2")
    assert (r["page"], r["total_shown"], r["total_city"], r["last_page"]) == (2, 68, 259, False)
    assert [d["id"] for d in r["docs"]] == ["abc123"] and r["docs"][0]["pets"] == "Husdjur ok"


def test_a_translated_page_is_not_read():
    r = run("samtrygg/extract.js", "samtrygg/search_translated.html", "https://www.samtrygg.se/RentalObject/NewSearch")
    assert r == {"translated": True, "lang": "en"}


def test_samtrygg_object_page_uses_json_ld_and_ignores_similar_listings():
    r = run("samtrygg/detail_extract.js", "samtrygg/object_page.html", "https://www.samtrygg.se/object/abc123/x")
    assert r["start"] == "2026-08-01" and r["price"] == 12500 and r["photo_count"] == 3
    assert r["facts"]["VÅNING"] == "3" and r["facts"]["FRÅN"] == "18 nov. 2026"     # not the similar card's floor 9
    assert (r["pets"], r["pets_evidence"]) == ("ask", "Husdjur tillåtet — saknas")
    assert r["price_note"] == "inkl. serviceavgift & bredband" and r["area"] == "Exempelby"
    assert r["amenities"] == ["Balkong"]                                       # visible rows, not the JSON-LD list
    assert r["utilities"] == ["Värme — ingår", "El — tillgängligt mot kostnad"]
    gone = run("samtrygg/detail_extract.js", "samtrygg/gone_page.html", "https://www.samtrygg.se/object/abc124/x")
    assert gone["listing"] is False


@pytest.mark.parametrize("mode", ["", "hydrated"])
def test_qasa_listing_page_home_object(mode):
    # gate B: after hydration Next.js empties self.__next_f; the state is read from the original <script> tags
    r = run("qasa/detail_extract.js", "qasa/detail_full.html", "https://qasa.com/se/sv/home/1400001", mode)
    assert r["parsed_as_json"] and r["status"] == "normal" and (r["floor"], r["buildYear"]) == (2, 1962)
    assert r["duration"]["endUfn"] is True and [t["type"] for t in r["traits"]] == ["balcony", "pets", "furniture"]
    assert r["furnishing"] == "partially_furnished" and r["monthlyCost"] == 11654
    assert r["description"] == "Ljus tvåa med balkong mot en påhittad park."   # a "$5c" flight reference, resolved
    assert r["photos"] == ["https://img.example/a.jpg", "https://img.example/b.jpg"]   # in upload order
    missing = run("qasa/detail_extract.js", "qasa/detail_missing.html", "https://qasa.com/se/sv/home/1400002", mode)
    assert missing["listing"] is False and missing["status"] == "not_found"


def test_qasa_unreadable_state_is_unknown_never_not_found():
    r = run("qasa/detail_extract.js", "qasa/detail_nostate.html", "https://qasa.com/se/sv/home/1400003")
    assert r["listing"] is None and r["status"] == "unknown"


def test_qasa_search_page_keeps_whole_nodes():
    r = run("qasa/extract.js", "qasa/search_page.html", "https://qasa.com/se/sv/find-home?page=1")
    d = r["docs"][0]
    assert "__typename" not in json.dumps(d) and "publishedOrBumpedAt" in d and "displayStreetNumber" in d


def test_samtrygg_status_from_http_code_badge_and_json_ld():
    url = "https://www.samtrygg.se/object/abc124/x"
    let = run("samtrygg/status_check.js", "samtrygg/gone_page.html", url, "http=410")
    assert let["status"] == "rented" and let["evidence"]["value"] == "Uthyrd" and let["evidence"]["http"] == 410
    assert run("samtrygg/status_check.js", "samtrygg/object_page.html", url, "http=404")["status"] == "not_found"
    open_ = run("samtrygg/status_check.js", "samtrygg/object_page.html", url, "http=200")
    assert open_["status"] == "open" and open_["price"] == 12500 and open_["evidence"]["rule"].startswith("JSON-LD")
    assert run("samtrygg/status_check.js", "samtrygg/search_translated.html", url) == {"translated": True, "lang": "en"}


def test_qasa_status_from_home_status(tmp_path):
    url = "https://qasa.com/se/sv/home/1400001"
    open_ = run("qasa/status_check.js", "qasa/detail_full.html", url, "hydrated")
    assert open_["status"] == "open" and open_["price"] == 11654
    page = (TESTS / "fixtures" / "qasa" / "detail_full.html").read_text(encoding="utf-8")
    archived = tmp_path / "archived.html"
    archived.write_text(page.replace('status\\":\\"normal', 'status\\":\\"archived'), encoding="utf-8")
    assert run("qasa/status_check.js", archived, url)["status"] == "removed"
    gone = run("qasa/status_check.js", "qasa/detail_missing.html", "https://qasa.com/se/sv/home/1400002")
    assert gone["status"] == "not_found"
    unread = run("qasa/status_check.js", "qasa/detail_nostate.html", "https://qasa.com/se/sv/home/1400003")
    assert unread["status"] == "unknown"                    # never not_found without positive evidence


def _bf_page(tmp_path, name: str, box: str, conditions: str = "") -> Path:
    page = tmp_path / f"{name}.html"
    page.write_text(f"""<!doctype html><html lang="sv"><head><title>Exempelgatan 1</title></head><body>
      <div class="house-body-intresseanmalan"><div class="house-content"><strong>{box.split('|')[0]}</strong>
      {''.join(f'<p>{line}</p>' for line in box.split('|')[1:])}</div></div>
      <h2 id="kontrollera-villkor">Kontrollera att du uppfyller hyresvärdens villkor</h2><p>{conditions}</p>
      </body></html>""", encoding="utf-8")
    return page


def test_bostadsformedlingen_status_and_queue_place(tmp_path):
    url = "https://bostad.stockholm.se/bostad/202600001/"
    cap = run("bostadsformedlingen/status_check.js", _bf_page(
        tmp_path, "cap", "Du kan inte anmäla intresse på detta objekt|Din preliminära plats just nu:|174 av 174",
        "Du har uppnått max antal samtidiga intresseanmälningar. Du kan som mest ha tre intresseanmälningar samtidigt."), url)
    assert cap["status"] == "open"
    assert cap["queue"] == {"logged_in": True, "registered": False, "can_apply": False, "place": 174, "of": 174,
                            "reason": "max_applications", "queue_since": None}
    reg = run("bostadsformedlingen/status_check.js", _bf_page(
        tmp_path, "reg", "Du har anmält intresse|Hantera din intresseanmälan på Mina sidor|Din kötid: 2026-11-30|"
                         "Din preliminära plats just nu: 12 av 40"), url)["queue"]
    assert (reg["registered"], reg["place"], reg["of"], reg["reason"], reg["queue_since"]) == (True, 12, 40, "registered", "2026-11-30")
    mina = tmp_path / "mina.html"           # registered: the place is on Mina sidor's registration card
    mina.write_text("""<html><body>
      <div class="bems-intresseanmalankort"><a href="/bostad/202600009/avanmal/">Avanmäl</a>
        <div class="bems-intresseanmalankort__queue-chip">Köplats: 9 av 9</div></div>
      <div class="bems-intresseanmalankort"><a href="/bostad/202600001/avanmal/">Avanmäl</a>
        <div class="bems-intresseanmalankort__queue-chip"><span>Köplats:</span> <span>98 av 102</span></div></div>
      </body></html>""", encoding="utf-8")
    only_since = run("bostadsformedlingen/status_check.js", _bf_page(
        tmp_path, "reg2", "Du har anmält intresse|Hantera din intresseanmälan på Mina sidor|Din kötid: 2026-11-30"), url,
        f"fetch={mina}")["queue"]
    assert (only_since["registered"], only_since["place"], only_since["of"]) == (True, 98, 102)
    cond = run("bostadsformedlingen/status_check.js", _bf_page(
        tmp_path, "cond", "Du kan inte anmäla intresse på detta objekt|Din preliminära plats just nu: 3 av 9",
        "Inkomst minst tre gånger hyran."), url)["queue"]
    assert cond["reason"] == "conditions" and cond["can_apply"] is False
    out = run("bostadsformedlingen/status_check.js", _bf_page(tmp_path, "out", "För att anmäla intresse behöver du logga in"), url)
    assert out["status"] == "open" and out["queue"] == {"logged_in": False}
    let = run("bostadsformedlingen/status_check.js", _bf_page(tmp_path, "let", "Bostaden är förmedlad"), url)
    assert let["status"] == "rented" and "queue" not in let
