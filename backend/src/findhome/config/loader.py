"""Load, validate and cross-check every YAML config into one ConfigBundle.

Order: parse YAML → validate against config/schemas/<name>.schema.json → cross-file checks
→ typed models → config_hash. Errors are collected (not raised one by one) so
`findhome config validate` can report everything at once.
"""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass, field
from datetime import date
from pathlib import Path
from typing import Any

from jsonschema import Draft202012Validator, FormatChecker
from ruamel.yaml import YAML

from findhome.config import models as m
from findhome.config.timegrid import parse_hhmm
from findhome.core.paths import config_dir as default_config_dir
from findhome.core.paths import sites_dir as default_sites_dir

# file stem -> model; order matters only for error readability
CONFIG_FILES: dict[str, type[m._Base]] = {
    "profile": m.Profile,
    "filters_catalog": m.FiltersCatalog,
    "locations": m.Locations,
    "time_model": m.TimeModel,
    "poi": m.Poi,
    "tags": m.Tags,
    "providers": m.Providers,
    "agent": m.AgentConfig,
    "geo": m.GeoConfig,
    "search_area": m.SearchArea,
    "area_aliases": m.AreaAliases,
    "transit_colours": m.TransitColours,
    "zone": m.ZoneConfig,
    "pet_rules": m.PetRules,
    "contact": m.ContactConfig,
}
# files whose content changes scores; their canonical JSON makes the config hash
SCORING_FILES = ("profile", "locations", "time_model", "poi", "search_area")
# ("pet_rules" changes pet statuses at ingest, not scores; "tags" holds the lifecycle statuses and feedback tags, which
#  no score reads; "contact" holds your details for the Chat page's messages: none is part of the hash, so editing them
#  keeps the scores)


class ConfigError(Exception):
    def __init__(self, errors: list[str]):
        super().__init__("\n".join(errors))
        self.errors = errors


@dataclass
class ConfigBundle:
    profile: m.Profile
    filters_catalog: m.FiltersCatalog
    locations: m.Locations
    time_model: m.TimeModel
    poi: m.Poi
    tags: m.Tags
    providers: m.Providers
    agent: m.AgentConfig
    geo: m.GeoConfig
    search_area: m.SearchArea
    area_aliases: m.AreaAliases
    transit_colours: m.TransitColours
    zone: m.ZoneConfig
    pet_rules: m.PetRules
    contact: m.ContactConfig
    sites: dict[str, m.SiteConfig]
    raw: dict[str, Any] = field(repr=False)
    config_hash: str = ""
    site_hashes: dict[str, str] = field(default_factory=dict)
    warnings: list[str] = field(default_factory=list)


# keys the app no longer reads: a warning, never an error, so an older personal file still loads
RETIRED_PREFERENCES = {"commute": "the minutes to your points count in the transport group (its reach); the Commute "
                                  "card on the listing page is a manual check outside the score. Remove it from your "
                                  "profile.yaml"}


def _warnings(raw: dict[str, Any]) -> list[str]:
    out = []
    for kind, k in ((raw.get("profile") or {}).get("kinds") or {}).items():
        for name, why in RETIRED_PREFERENCES.items():
            if name in ((k or {}).get("preferences") or {}):
                out.append(f"profile.yaml: kinds/{kind}/preferences/{name}: ignored ({why})")
    return out


def _yaml() -> YAML:
    y = YAML(typ="safe", pure=True)
    return y


def read_yaml(path: Path) -> Any:
    with path.open(encoding="utf-8") as fh:
        return _yaml().load(fh)


def _jsonable(obj: Any) -> Any:
    if isinstance(obj, dict):
        return {str(k): _jsonable(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_jsonable(v) for v in obj]
    if isinstance(obj, date):
        return obj.isoformat()
    return obj


def canonical_hash(*docs: Any) -> str:
    payload = json.dumps([_jsonable(d) for d in docs], sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    return hashlib.sha256(payload.encode()).hexdigest()[:16]


def _validator(schemas_dir: Path, name: str) -> Draft202012Validator:
    schema = json.loads((schemas_dir / f"{name}.schema.json").read_text(encoding="utf-8"))
    return Draft202012Validator(schema, format_checker=FormatChecker())


def schema_errors(schemas_dir: Path, name: str, data: Any, label: str) -> list[str]:
    errs = sorted(_validator(schemas_dir, name).iter_errors(_jsonable(data)), key=lambda e: list(e.path))
    return [f"{label}: /{'/'.join(map(str, e.path))}: {e.message}" for e in errs]


def _cross_checks(raw: dict[str, Any], sites: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    catalog = raw["filters_catalog"]["filters"]
    for kind, prof in raw["profile"]["kinds"].items():
        for key in prof.get("hard_filters", {}):
            if key not in catalog:
                errors.append(f"profile.yaml: kinds/{kind}/hard_filters/{key}: not in filters_catalog.yaml")
            elif kind not in catalog[key]["kinds"]:
                errors.append(f"profile.yaml: kinds/{kind}/hard_filters/{key}: filter not defined for kind '{kind}'")
    # in --permission-mode dontAsk a lone Write(path) rule is denied: the agent can create the file only with Edit too
    for name, prof in (raw.get("agent", {}).get("profiles") or {}).items():
        tools = set(prof.get("allowed_tools") or [])
        for t in sorted(tools):
            if t.startswith("Write(") and "Edit(" + t[len("Write("):] not in tools:
                errors.append(f"agent.yaml: profiles/{name}/allowed_tools: {t} needs {'Edit(' + t[len('Write('):]} too "
                              "(a lone Write rule is denied in dontAsk mode)")
    cats = raw["locations"]["categories"]
    day_types = raw["time_model"]["day_types"]
    seen_ids: set[str] = set()
    for i, p in enumerate(raw["locations"]["points"]):
        where = f"locations.yaml: points/{i} ({p.get('id')})"
        if p["id"] in seen_ids:
            errors.append(f"{where}: duplicate id")
        seen_ids.add(p["id"])
        if p["category"] not in cats:
            errors.append(f"{where}: category '{p['category']}' not in categories")
        for j, t in enumerate(p["trips"]):
            for dt in t["day_types"]:
                if dt not in day_types:
                    errors.append(f"{where}: trips/{j}: day_type '{dt}' not in time_model.yaml day_types")
            if not t.get("windows") and not t.get("use_default_grid"):
                errors.append(f"{where}: trips/{j}: needs windows or use_default_grid: true")
            for k, w in enumerate(t.get("windows", [])):
                if parse_hhmm(w["from"]) == parse_hhmm(w["to"]) and w.get("step_min", 60) <= 0:
                    errors.append(f"{where}: trips/{j}/windows/{k}: empty window")
    prio = raw["providers"]["mode_priority"]
    routing = raw["providers"]["routing"]
    for mode, names in prio.items():
        for n in names:
            if n not in routing:
                errors.append(f"providers.yaml: mode_priority/{mode}: unknown provider '{n}'")
    poi_cats = set((raw["poi"] or {}).get("categories", {}))
    for sid, ts in ((raw.get("zone") or {}).get("target_sets") or {}).items():
        for cat in ts.get("poi", []):
            if cat not in poi_cats:
                errors.append(f"zone.yaml: target_sets/{sid}/poi: '{cat}' not in poi.yaml categories")
    zone_sets = set((raw.get("zone") or {}).get("target_sets") or {})
    for s in (((raw.get("zone") or {}).get("house") or {}).get("sets") or []):
        if s not in zone_sets:
            errors.append(f"zone.yaml: house/sets: '{s}' not in target_sets")
    for s in (((raw.get("zone") or {}).get("indices") or {}).get("services") or {}).get("sets", []):
        if s not in zone_sets:
            errors.append(f"zone.yaml: indices/services/sets: '{s}' not in target_sets")
    for slug, site in sites.items():
        for key in site.get("filter_map", {}):
            if key not in catalog:
                errors.append(f"sites/{slug}/site.yaml: filter_map/{key}: not in filters_catalog.yaml")
        if site.get("slug") != slug:
            errors.append(f"sites/{slug}/site.yaml: slug '{site.get('slug')}' does not match folder name")
        for platform, target in (site.get("platforms") or {}).items():
            if target not in sites:
                errors.append(f"sites/{slug}/site.yaml: platforms/{platform}: '{target}' is not a registered site")
        if site.get("role") == "origin" and site.get("status") == "active":
            errors.append(f"sites/{slug}/site.yaml: an origin-only site is never scanned: status must not be active")
    errors += _contact_checks(raw.get("contact") or {}, sites)
    errors += _auto_tag_checks(raw.get("tags") or {})
    errors += _area_checks(raw)
    return errors


def _contact_checks(contact: dict[str, Any], sites: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for slug in contact.get("sites") or {}:
        if slug not in sites:
            errors.append(f"contact.yaml: sites/{slug}: not a registered site")
    d = contact.get("defaults") or {}
    if d.get("language", "ad") != "ad" and d.get("language") not in (d.get("languages") or []):
        errors.append(f"contact.yaml: defaults/language: '{d.get('language')}' is neither 'ad' nor in languages")
    if d.get("translation") and d["translation"] not in (d.get("languages") or []):
        errors.append(f"contact.yaml: defaults/translation: '{d['translation']}' not in languages")
    if d.get("tone") not in (d.get("tones") or {}):
        errors.append(f"contact.yaml: defaults/tone: '{d.get('tone')}' not in tones")
    if d.get("length") not in (d.get("lengths") or {}):
        errors.append(f"contact.yaml: defaults/length: '{d.get('length')}' not in lengths")
    for name, (lo, hi) in ((d.get("lengths") or {}).items()):
        if lo > hi:
            errors.append(f"contact.yaml: defaults/lengths/{name}: min {lo} is above max {hi}")
    ids = [q.get("id") for q in contact.get("usual_questions") or []]
    for dup in sorted({i for i in ids if ids.count(i) > 1}):
        errors.append(f"contact.yaml: usual_questions: duplicate id '{dup}'")
    return errors


def _auto_tag_checks(tags: dict[str, Any]) -> list[str]:
    from findhome.domain.feedback_guess import AUTO_FIELDS, AUTO_TESTS

    known = {k for group in (tags.get("tags") or {}).values() for k in (group or {})}
    errors: list[str] = []
    for i, r in enumerate(tags.get("auto_tags") or []):
        where = f"tags.yaml: auto_tags/{i}"
        if r.get("tag") not in known:
            errors.append(f"{where}: tag '{r.get('tag')}' is not in tags.positive or tags.negative")
        if "field" in r and r["field"] not in AUTO_FIELDS:
            errors.append(f"{where}: field '{r['field']}' is not one of {', '.join(sorted(AUTO_FIELDS))}")
        tests = [t for t in AUTO_TESTS if t in r]
        if len(tests) != 1:
            errors.append(f"{where}: needs exactly one test of {', '.join(AUTO_TESTS)}")
    return errors


def _area_checks(raw: dict[str, Any]) -> list[str]:
    from shapely.geometry import shape

    from findhome.geo.store import load_zones

    errors: list[str] = []
    pieces = raw["search_area"].get("pieces") or []
    ids = [p["id"] for p in pieces]
    for dup in sorted({i for i in ids if ids.count(i) > 1}):
        errors.append(f"search_area.yaml: pieces: duplicate id '{dup}'")
    zones = load_zones()
    for i, p in enumerate(pieces):
        where = f"search_area.yaml: pieces/{i} ({p['id']})"
        if p.get("geometry"):
            try:
                if not shape(p["geometry"]).is_valid:
                    errors.append(f"{where}: geometry is not a valid polygon")
            except Exception as exc:  # noqa: BLE001 - any GeoJSON problem
                errors.append(f"{where}: geometry: {exc}")
        if zones is not None:
            unknown = [z for z in p.get("zones") or [] if z not in zones.zones]
            if unknown:
                errors.append(f"{where}: unknown zone ids {unknown[:5]} (rebuild with: findhome geo fetch zones)")
    known = zones.zones if zones is not None else None
    for name, zs in (raw["area_aliases"].get("aliases") or {}).items():
        if known is not None and any(z not in known for z in zs):
            errors.append(f"area_aliases.yaml: aliases/{name}: unknown zone ids")
    return errors


def load_sites(sites_dir: Path, schemas_dir: Path) -> tuple[dict[str, Any], list[str]]:
    raw_sites: dict[str, Any] = {}
    errors: list[str] = []
    if not sites_dir.exists():
        return raw_sites, errors
    for path in sorted(sites_dir.glob("*/site.yaml")):
        slug = path.parent.name
        if slug.startswith("_"):
            continue  # templates
        try:
            data = read_yaml(path)
        except Exception as exc:  # noqa: BLE001 - report any YAML error
            errors.append(f"sites/{slug}/site.yaml: YAML error: {exc}")
            continue
        errors += schema_errors(schemas_dir, "site", data, f"sites/{slug}/site.yaml")
        raw_sites[slug] = data
    return raw_sites, errors


def load_all(config_dir: Path | None = None, sites_dir: Path | None = None) -> ConfigBundle:
    """Load everything or raise ConfigError with the full list of problems."""
    cdir = Path(config_dir or default_config_dir())
    sdir = Path(sites_dir or default_sites_dir())
    schemas = cdir / "schemas"
    raw: dict[str, Any] = {}
    errors: list[str] = []
    for name in CONFIG_FILES:
        path = cdir / f"{name}.yaml"
        if not path.exists():
            example = cdir / f"{name}.example.yaml"
            hint = f" (personal file: copy {example.name} to {path.name}, or run scripts/ensure-env.sh)" if example.exists() else ""
            errors.append(f"{name}.yaml: missing{hint}")
            continue
        try:
            raw[name] = read_yaml(path)
        except Exception as exc:  # noqa: BLE001
            errors.append(f"{name}.yaml: YAML error: {exc}")
            continue
        errors += schema_errors(schemas, name, raw[name], f"{name}.yaml")
    raw_sites, site_errors = load_sites(sdir, schemas)
    errors += site_errors
    if errors:
        raise ConfigError(errors)
    errors += _cross_checks(raw, raw_sites)
    if errors:
        raise ConfigError(errors)
    parsed = {name: model.model_validate(_jsonable(raw[name])) for name, model in CONFIG_FILES.items()}
    sites = {slug: m.SiteConfig.model_validate(_jsonable(d)) for slug, d in raw_sites.items()}
    from findhome.pipeline.config import pipeline_errors

    errors += pipeline_errors(parsed["agent"], sites)
    if errors:
        raise ConfigError(errors)
    return ConfigBundle(
        **parsed,
        sites=sites,
        raw=raw,
        config_hash=canonical_hash(*(raw[n] for n in SCORING_FILES)),
        site_hashes={slug: canonical_hash(d) for slug, d in raw_sites.items()},
        warnings=_warnings(raw),
    )


def validate_all(config_dir: Path | None = None, sites_dir: Path | None = None) -> list[str]:
    try:
        load_all(config_dir, sites_dir)
    except ConfigError as exc:
        return exc.errors
    return []
