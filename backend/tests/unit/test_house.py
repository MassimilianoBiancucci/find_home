"""House analysis helpers on the hand-made 3×3 street grid of test_heatmap (100 m blocks, 1 m/s). Fictional data."""
from __future__ import annotations

from shapely.geometry import Point

from findhome.zone.heatmap import ExtentGraph
from findhome.zone.house import better_than, estimates, insights, walk_paths
from findhome.zone.targets import Target
from test_heatmap import EXT, P, STEP, X0, Y0, _grid


def _eg():
    return ExtentGraph(_grid(), EXT, P, [])


def test_walk_paths_nearest_target_path_and_count():
    eg = _eg()
    house = Point(X0 + 10, Y0)                                       # 10 m east of node 1, on the bottom street
    targets = {"a": [Target(Point(X0 + 2 * STEP, Y0), "Corner shop"), Target(Point(X0 + 2 * STEP, Y0 + 2 * STEP), "Far shop")]}
    w = walk_paths(eg, house, targets, cutoff_s=1000, within_s=250)["a"]
    assert w.target_name == "Corner shop" and w.minutes == round(210 / 60, 1)     # 10 m snap + 2 blocks
    assert w.count_within == 1                                                    # the far shop is 410 s away
    assert w.path[0] != w.path[-1] and len(w.path) >= 4                           # house, nodes 1-2-3, target
    assert 200 <= w.metres <= 230
    assert [n["name"] for n in w.nearby] == ["Corner shop", "Far shop"] and w.nearby[0]["minutes"] == w.minutes   # nearest first


def test_walk_paths_nothing_within_cutoff():
    eg = _eg()
    w = walk_paths(eg, Point(X0, Y0), {"a": [Target(Point(X0 + 2 * STEP, Y0 + 2 * STEP), "Far")]}, cutoff_s=150, within_s=100)["a"]
    assert w.minutes is None and w.path == [] and w.count_within == 0


SHOPS = {"a": [Target(Point(X0 + STEP, Y0), "Kiosk", "n1", "shop"), Target(Point(X0 + 2 * STEP, Y0), "Market", "n2", "shop"),
               Target(Point(X0 + 2 * STEP, Y0 + 2 * STEP), "Hall", "n3", "hall")]}


def test_walk_paths_an_excluded_place_gives_way_to_the_next_nearest():
    w = walk_paths(_eg(), Point(X0, Y0), SHOPS, 1000, 250, excluded={"n1"})["a"]
    assert (w.target_id, w.target_name, w.count_within, w.chosen) == ("n2", "Market", 1, False)
    assert [p["id"] for p in w.nearby] == ["n2", "n3"] == w.place_ids and [p["id"] for p in w.excluded] == ["n1"]


def test_walk_paths_a_chosen_place_is_walked_to_and_the_count_stays():
    eg = _eg()
    near, far = (walk_paths(eg, Point(X0, Y0), SHOPS, 1000, 250, choices=c)["a"] for c in ({}, {"a": "n3"}))
    assert near.target_id == "n1" and (far.target_id, far.chosen) == ("n3", True)
    assert far.minutes > near.minutes and far.count_within == near.count_within == 2
    gone = walk_paths(eg, Point(X0, Y0), SHOPS, 1000, 250, choices={"a": "n9"})["a"]      # no longer listed
    assert (gone.target_id, gone.chosen) == ("n1", False)


def test_target_points_counts_a_place_of_two_categories_once():
    from shapely.strtree import STRtree

    from findhome.config.models import TargetSet
    from findhome.geo.store import PoiIndex
    from findhome.zone.targets import target_points

    def index(cat, ids):
        pts = [Point(i, 0) for i in range(len(ids))]
        return PoiIndex(cat, [{"properties": {"id": i, "name": i}} for i in ids], pts, STRtree(pts), 0)
    pois = {"gym": index("gym", ["n1", "n2"]), "sats": index("sats", ["n1"])}
    got = target_points(TargetSet(label="Gyms", poi=["gym", "sats"]), Point(0, 0).buffer(10), None, pois.get)
    assert sorted((t.id, t.category) for t in got) == [("n1", "sats"), ("n2", "gym")]


def test_estimates_cheapest_station_then_zone_then_none():
    rows = [  # station minutes to the point, per window
        {"station_key": "s1", "point_id": "office", "direction": "to_point", "day_type": "weekday", "window_label": "am",
         "window_weight": 1.0, "minutes": 20},
        {"station_key": "s2", "point_id": "office", "direction": "to_point", "day_type": "weekday", "window_label": "am",
         "window_weight": 1.0, "minutes": 15},
        {"station_key": "s2", "point_id": "office", "direction": "from_point", "day_type": "weekday", "window_label": "pm",
         "window_weight": 0.5, "minutes": 30},
    ]
    zone_rows = [{"point_id": "hub", "window_weight": 1.0, "minutes": 40}]
    out = {e["point_id"]: e for e in estimates({"s1": 3, "s2": 12}, rows, zone_rows,
                                               {"office": "Office", "hub": "Hub", "gym": "Gym"})}
    # am: s1 3 + 20 = 23 beats s2 12 + 15 = 27; pm: only s2, 42; weighted (23 × 1 + 42 × 0.5) / 1.5
    assert out["office"]["source"] == "stations" and out["office"]["minutes"] == round((23 + 21) / 1.5, 1)
    assert out["office"]["station"] == "s1" and out["office"]["walk_min"] == 3
    assert out["hub"] == {"point_id": "hub", "label": "Hub", "source": "zone", "minutes": 40.0}
    assert out["gym"]["minutes"] is None and out["gym"]["source"] is None


def test_better_than_and_insight_lines():
    assert better_than(30, [20, 30, 40, 50]) == 62.5            # two longer, one tie (half)
    assert better_than(30, []) is None
    house = {"walk_colours": {"green": 5, "yellow": 10}, "set_labels": {"grocery": "Groceries", "vet": "Vets"},
             "walks": {"grocery": {"minutes": 3.1}, "vet": {"minutes": None}}}
    est = [{"point_id": "office", "label": "Office", "minutes": 34.0}, {"point_id": "hub", "label": "Hub", "minutes": None}]
    out = insights(house, {"grocery": {"walk_min": 6}}, est, {"office": 31.0}, {"office": [20, 40, 50, 60]}, {})
    assert out["sets"][0] == {"set": "grocery", "text": "Groceries: 3.1 min (zone median 6 min)", "tone": "good"}
    assert out["sets"][1]["tone"] == "bad" and "none within reach" in out["sets"][1]["text"]
    assert out["points"][0]["text"] == "Office: 34 min estimate (zone 31 min, better than 75% of zones)"
    assert out["points"][0]["compare"] == "zone 31 min, better than 75% of zones"
    assert out["points"][0]["tone"] == "good" and out["points"][1]["text"] == "Hub: not computed yet"
    own = insights(house, None, est, {}, {}, {"office": 28.0})
    assert own["points"][0]["text"] == "Office: 28 min"         # the exact route wins over the estimate


def test_reach_picks_the_best_source_and_blends_into_transport():
    from findhome.zone.house import house_scores, pick_minutes, reach

    est = [{"point_id": "a", "minutes": 50.0, "source": "stations"}, {"point_id": "b", "minutes": 40.0, "source": "zone"},
           {"point_id": "c", "minutes": 30.0, "source": "stations"}, {"point_id": "d", "minutes": None, "source": None}]
    picked = pick_minutes({"a": 25.0, "b": 20.0}, est)                 # exact routes, else the estimate
    assert picked == {"a": (25.0, "house_trip"), "b": (20.0, "house_trip"), "c": (30.0, "stations"), "d": (None, None)}
    cfg = {"weight": 0.6, "good_min": 20.0, "bad_min": 60.0}
    r = reach(picked, {"a": "A"}, {"a": 2.0, "b": 1.0, "c": 1.0}, cfg)
    # a: (60-25)/40 = 0.875 ×2, b: 1.0 ×1, c: 0.75 ×1 → 3.5 / 4
    assert r["value"] == 87.5 and r["estimated"] is True and [x["estimate"] for x in r["rows"]] == [False, False, True, False]
    sc = house_scores({"transport": 50.0, "services": 70.0}, r, cfg, {"transport": 0.5, "services": 0.5})
    assert sc["transport"] == round(0.4 * 50 + 0.6 * 87.5, 1) and sc["combined"] == round((sc["transport"] + 70) / 2, 1)
    assert sc["derivation"]["scale"] == 100 and "point(s) estimated" in sc["derivation"]["note"]
    exact = reach({"a": (25.0, "house_trip")}, {}, {}, cfg)
    assert exact["estimated"] is False
    alone = house_scores({"transport": 50.0, "services": None}, reach({}, {}, {}, cfg), cfg, None)
    assert alone["transport"] == 50.0 and alone["reach"] is None
