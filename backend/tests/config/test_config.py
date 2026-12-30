from __future__ import annotations

import pytest
from ruamel.yaml import YAML

from findhome.config.loader import CONFIG_FILES, ConfigError, canonical_hash, load_all, validate_all
from findhome.config.timegrid import expand, grid_slots, window_slots
from findhome.config.writer import apply_ops, write_text


def test_example_configs_are_valid(tmp_repo):
    """Validates what a fresh clone gets: the committed examples plus the shared files (personal files are not read)."""
    assert validate_all(tmp_repo / "config", tmp_repo / "sites") == []


def test_every_config_parses_into_its_model(tmp_repo):
    bundle = load_all(tmp_repo / "config", tmp_repo / "sites")
    for name in CONFIG_FILES:
        assert getattr(bundle, name) is not None
    assert len(bundle.config_hash) == 16


def test_hash_ignores_key_order_and_tracks_values():
    a = {"x": 1, "y": {"b": 2, "a": 3}}
    b = {"y": {"a": 3, "b": 2}, "x": 1}
    assert canonical_hash(a) == canonical_hash(b)
    assert canonical_hash(a) != canonical_hash({**a, "x": 2})


def test_weight_change_changes_config_hash(tmp_repo):
    before = load_all(tmp_repo / "config", tmp_repo / "sites").config_hash
    apply_ops("profile", [{"op": "replace", "path": "/kinds/rent/preferences/cost/weight", "value": 5}],
              tmp_repo / "config", tmp_repo / "sites")
    after = load_all(tmp_repo / "config", tmp_repo / "sites").config_hash
    assert before != after


def test_a_retired_commute_group_warns_and_still_loads(tmp_repo):
    assert load_all(tmp_repo / "config", tmp_repo / "sites").warnings == []
    apply_ops("profile", [{"op": "add", "path": "/kinds/rent/preferences/commute",
                           "value": {"enabled": True, "weight": 4, "params": {"good_min": 20}}}],
              tmp_repo / "config", tmp_repo / "sites")
    b = load_all(tmp_repo / "config", tmp_repo / "sites")
    assert len(b.warnings) == 1 and "preferences/commute: ignored" in b.warnings[0]
    from findhome.domain.scoring import score_listing

    assert "commute" not in score_listing(b, {"listing_kind": "rent", "pet_status": "yes"})["breakdown"]


def test_midnight_window_expands_to_ten_slots():
    slots = window_slots({"type": "depart_at", "from": "18:00", "to": "03:00", "step_min": 60})
    assert len(slots) == 10
    assert slots[-1].label == "03:00+1d"


def test_default_grid_merges_dense_window():
    grid = {"from": "07:00", "to": "03:00", "step_min": 60, "dense": [{"from": "07:00", "to": "09:00", "step_min": 15}]}
    labels = [s.label for s in grid_slots(grid)]
    assert labels[:9] == ["07:00", "07:15", "07:30", "07:45", "08:00", "08:15", "08:30", "08:45", "09:00"]
    assert labels[-1] == "03:00+1d"
    assert len(labels) == len(set(labels))


def test_expand_inclusive_end():
    assert expand("08:00", "09:00", 30) == [480, 510, 540]


def test_writer_preserves_comments(tmp_repo):
    path = tmp_repo / "config" / "locations.yaml"
    assert "Points you care about" in path.read_text()
    apply_ops("locations", [{"op": "replace", "path": "/points/0/weight", "value": 0.9}],
              tmp_repo / "config", tmp_repo / "sites")
    text = path.read_text()
    assert "Points you care about" in text
    assert YAML(typ="safe").load(text)["points"][0]["weight"] == 0.9


def test_writer_can_add_a_generic_point(tmp_repo):
    point = {"id": "gym", "category": "generic", "label": "Climbing gym", "coords": [59.31, 18.07],
             "modes": ["bike"], "trips": [{"direction": "both", "day_types": ["saturday"],
                                           "windows": [{"type": "arrive_by", "from": "10:00", "to": "12:00"}]}]}
    apply_ops("locations", [{"op": "add", "path": "/points/-", "value": point}], tmp_repo / "config", tmp_repo / "sites")
    ids = [p.id for p in load_all(tmp_repo / "config", tmp_repo / "sites").locations.points]
    assert ids[-1] == "gym"


def test_writer_rejects_invalid_and_keeps_file(tmp_repo):
    path = tmp_repo / "config" / "locations.yaml"
    original = path.read_text()
    with pytest.raises(ConfigError) as exc:
        apply_ops("locations", [{"op": "replace", "path": "/points/0/category", "value": "nope"}],
                  tmp_repo / "config", tmp_repo / "sites")
    assert "category 'nope'" in str(exc.value)
    assert path.read_text() == original


def test_unknown_day_type_and_filter_are_reported(tmp_repo):
    cfg = tmp_repo / "config"
    text = (cfg / "profile.yaml").read_text().replace("min_rooms_rok: 2", "min_rooms_rok: 2\n      bogus_filter: 1", 1)
    with pytest.raises(ConfigError):
        write_text("profile", text, cfg, tmp_repo / "sites")
    loc = (cfg / "locations.yaml").read_text().replace("day_types: [weekday]", "day_types: [holiday]", 1)
    with pytest.raises(ConfigError) as exc:
        write_text("locations", loc, cfg, tmp_repo / "sites")
    assert "holiday" in str(exc.value)


def test_writer_styles_inserted_values(tmp_repo):
    """Inserted values look hand-written: flow lists/maps, quoted HH:MM, no YAML anchors when reused."""
    trips = [{"direction": "both", "day_types": ["weekday"],
              "windows": [{"type": "arrive_by", "from": "08:00", "to": "09:00"}]}]
    p1 = {"id": "a", "category": "generic", "label": "A", "coords": [59.3, 18.0], "modes": ["walk"], "trips": trips}
    p2 = {**p1, "id": "b", "label": "B"}
    apply_ops("locations", [{"op": "add", "path": "/points/-", "value": p1}, {"op": "add", "path": "/points/-", "value": p2}],
              tmp_repo / "config", tmp_repo / "sites")
    text = (tmp_repo / "config" / "locations.yaml").read_text()
    assert "&id" not in text and "*id" not in text
    assert '{type: arrive_by, from: "08:00", to: "09:00"}' in text
    assert "modes: [walk]" in text


def test_a_pipeline_with_an_unknown_step_or_a_disallowed_method_is_refused(tmp_repo):
    path = tmp_repo / "sites" / "qasa" / "site.yaml"
    text = path.read_text()
    scan = next(x for x in text.splitlines() if x.startswith("  scan:") and "on: true" in x)     # your settings may change
    score = next(x for x in text.splitlines() if x.startswith("  score:"))
    path.write_text(text.replace(scan, "  scan: {on: true, method: script}"))
    errors = validate_all(tmp_repo / "config", tmp_repo / "sites")
    assert any("pipeline/scan/method: script not allowed" in e for e in errors)
    path.write_text(text.replace(score, f"{score}\n  later: {{on: true}}", 1))
    assert any("later" in e for e in validate_all(tmp_repo / "config", tmp_repo / "sites"))
    path.write_text(text)
    from findhome.pipeline.config import site_pipeline

    b = load_all(tmp_repo / "config", tmp_repo / "sites")
    bf = site_pipeline(b, "bostadsformedlingen")
    assert bf["scan"]["method"] == "script" and bf["details"]["n"] == 50
    assert bf["status"] == {"on": True, "model": "sonnet", "n": 80, "method": "batch", "every_update": True}
    assert site_pipeline(b, "qasa")["pets"] == {"on": True, "model": "haiku", "n": 50}


def test_batch_reads_only_where_the_site_declares_them(tmp_repo):
    path = tmp_repo / "sites" / "samtrygg" / "site.yaml"
    text = path.read_text()
    line = next(x for x in text.splitlines() if x.strip().startswith("details:") and "on: true" in x)
    path.write_text(text.replace(line, "  details: {on: true, method: batch}"))
    errors = validate_all(tmp_repo / "config", tmp_repo / "sites")
    assert any("details/method: batch not allowed" in e for e in errors)
    path.write_text(text)
    from findhome.pipeline.config import site_pipeline

    b = load_all(tmp_repo / "config", tmp_repo / "sites")
    q = site_pipeline(b, "qasa")
    assert q["details"]["method"] == "batch" and q["status"]["method"] == "batch"


def test_a_complete_feed_site_has_a_status_step_only_to_read_its_pages_logged_in(tmp_repo):
    from findhome.pipeline.config import not_applicable, site_pipeline

    b = load_all(tmp_repo / "config", tmp_repo / "sites")
    assert not_applicable(b.sites["bostadsformedlingen"]) == {} and not_applicable(b.sites["qasa"]) == {}
    st = site_pipeline(b, "bostadsformedlingen")["status"]
    assert st["method"] == "batch" and st["every_update"] is True        # the queue place, read in your Chrome
    path = tmp_repo / "sites" / "bostadsformedlingen" / "site.yaml"
    text = path.read_text()
    no_batch = text.replace("    batch_reads:                # read logged in, in your Chrome: your queue place and "
                            "registrations (status_check.js)\n      status: {}\n", "", 1)
    assert no_batch != text
    path.write_text(no_batch)
    errors = validate_all(tmp_repo / "config", tmp_repo / "sites")
    assert any("pipeline/status: not part of this site's pipeline" in e and "complete feed" in e for e in errors)


def test_contact_cross_checks_and_hash(tmp_repo):
    cfg = tmp_repo / "config"
    before = load_all(cfg, tmp_repo / "sites").config_hash
    text = (cfg / "contact.yaml").read_text()
    bad = (text.replace("tone: friendly", "tone: grumpy", 1)
               .replace("  homeq:", "  nowhere: {channel: x}\n  homeq:", 1)
               .replace("id: length,", "id: included,", 1))
    with pytest.raises(ConfigError) as exc:
        write_text("contact", bad, cfg, tmp_repo / "sites")
    msg = str(exc.value)
    assert "defaults/tone: 'grumpy'" in msg and "sites/nowhere" in msg and "duplicate id 'included'" in msg
    write_text("contact", text.replace("first_name: Alex", "first_name: Robin", 1), cfg, tmp_repo / "sites")
    after = load_all(cfg, tmp_repo / "sites")
    assert after.contact.me.first_name == "Robin" and after.config_hash == before   # not a scoring file


def test_auto_tag_rules_are_checked(tmp_repo):
    cfg = tmp_repo / "config"
    text = (cfg / "tags.yaml").read_text()
    bad = text.replace("  - {tag: balcony, field: has_balcony, equals: true}",
                       "  - {tag: sunny, field: has_balcony, equals: true}\n"
                       "  - {tag: balcony, field: wallpaper, equals: true}\n"
                       "  - {tag: balcony, field: has_balcony, equals: true, below: 2}", 1)
    with pytest.raises(ConfigError) as exc:
        write_text("tags", bad, cfg, tmp_repo / "sites")
    msg = str(exc.value)
    assert "tag 'sunny' is not in" in msg and "field 'wallpaper'" in msg and "exactly one test" in msg
