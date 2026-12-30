# Architecture: configuration, locations and scoring

Everything the user may want to change lives in YAML, not in code. This page covers how the files are loaded and
validated, the locations model (points, trips, windows), the config hash, the commute matrix and scoring. See the
[introduction](introduction.md) for the other components.

**Personal files.** `locations.yaml`, `profile.yaml`, `search_area.yaml`, `contact.yaml`, `providers.env`, `site_logins.env` and `backend.env` hold the
user's own data. They are gitignored; each has a committed dummy sibling (`*.example.yaml`, `*.env.example`) that is
complete and valid, and `scripts/ensure-env.sh` creates a missing real file from it without overwriting. A missing
personal file makes `load_all` report which example to copy. Tests build their config from the examples. Rule and
checklist: [personal_data.md](../principles/personal_data.md); setup: [`config/README.md`](../../config/README.md).

## Files and validation

| File | Role |
|---|---|
| `profile.yaml` (personal; [example](../../config/profile.example.yaml)) | per listing kind: `hard_filters` (gate) and `preferences` (weighted groups) |
| [`filters_catalog.yaml`](../../config/filters_catalog.yaml) | canonical filter keys, used by `hard_filters` and every site's `filter_map`. Only hard filters can become URL params, and `pets_allowed` (derived from `pet_status_exclude`) and the move-in dates never do ([`resolve()`](../../backend/src/findhome/scanning/filters.py)): pets and dates are judged in the database |
| `locations.yaml` (personal; [example](../../config/locations.example.yaml)) | categories and points with trips and time windows |
| [`time_model.yaml`](../../config/time_model.yaml) | day types, default sampling grid, reliability statistics |
| [`poi.yaml`](../../config/poi.yaml) | nearby-service categories (OSM tags, radius, walking threshold, map icon and colour) |
| [`tags.yaml`](../../config/tags.yaml) | lifecycle statuses (per kind) and feedback reason tags. You set a home's status by hand; `new` stays until you change it (and glows on the map); `on_hold` is a home you want but cannot apply for yet; `assigned_elsewhere` one you applied for that went to someone else, kept apart from your own `rejected` (which feeds the agent's dislikes) (with `archived`, out of the running: no exact routes, jobs or pet questions, [`STOPPED_STATUSES`](../../backend/src/findhome/domain/lifecycle.py#L6)). A feedback tag counts in the history digest by its own list (positive = liked, negative = disliked), whatever the feedback's polarity. `auto_tags` lists rules that let the listing's facts decide a tag: a listing field (`has_balcony`, `pet_status`, `furnished`, `max_duration_months` …, or `building_age`: pre_war, post_war, modern or new_build from the build year, [`building_age()`](../../backend/src/findhome/domain/building.py#L16), which decides the `new_build` and `old_building` tags; `floor` decides `ground_floor`, floor 0 or below) or a score group, with one test (`equals`, `one_of`, `below`, `at_least`). When the fact is known the rule decides: it ticks the tag on the Feedback card when it holds, and rules it out of the feedback guess when it does not; an unknown fact (empty, or a pet status of unknown, ask or conflict) leaves the tag to the guess. Several rules on one tag must all hold; `tick: false` only rules a tag out (no pets: never cat friendly). The loader checks that the tag exists and the field is allowed ([`decided()`](../../backend/src/findhome/domain/feedback_guess.py#L143), [`auto_tags()`](../../backend/src/findhome/domain/feedback_guess.py#L160)). Every change is a listing event with its time, the base for application statistics. The UI shows them with spaces (`TagsStore.statusLabel()`) |
| [`providers.yaml`](../../config/providers.yaml) | routing, geocoding, POI providers, mode priority, budget, cache, prefilter, map style |
| [`agent.yaml`](../../config/agent.yaml) | agent profiles the app starts (browser scan, onboarding, pet job, scan, evaluate): command, prompt, parameters, allowed tools, launchers ([agent_contract.md](agent_contract.md#runs)); `pipeline.defaults`, the update steps' defaults (`routes.min_score`, [jobs.md](jobs.md#exact-routes-for-the-best-homes)) |
| `contact.yaml` (personal; [example](../../config/contact.example.yaml)) | your details for the [Chat](chat.md) page's messages to landlords: presentation, pets, usual questions (`when`: always, not stated in the ad, pets not confirmed), default language, tone, length and model per function, free instructions, one note per site (channel, character limit). Edited on Settings, or section by section on the Chat page (Save to contact.yaml writes it here for every listing, through `PATCH`-style ops of the config writer); not part of the config hash. Cross-file checks: `sites` keys are registered sites, `defaults` name a listed language, tone and length, question ids are unique ([`_contact_checks()`](../../backend/src/findhome/config/loader.py#L198)) |
| [`pet_rules.yaml`](../../config/pet_rules.yaml) | pet wording rules per language ([pets.md](pets.md)); applied at ingest, not part of the config hash |
| [`geo.yaml`](../../config/geo.yaml) | geodata region (municipalities) and dataset sources for `data/geo/` |
| `search_area.yaml` (personal; [example](../../config/search_area.example.yaml)) | the search area: weighted pieces, erasers, buffer (edited in Map → Area) |
| [`area_aliases.yaml`](../../config/area_aliases.yaml) | popular area names → zone ids (seeded from OSM place names) |
| [`transit_colours.yaml`](../../config/transit_colours.yaml) | line colours and labels per transit mode (GTFS has no colours) |
| `backend.env`, `providers.env` | process settings and provider keys (personal, gitignored; [`backend.env.example`](../../config/backend.env.example) and [`providers.env.example`](../../config/providers.env.example) committed) |
| `site_logins.env` | your email login to a site, read only when a login script asks ([jobs.md](jobs.md#logging-chrome-in-by-email); personal, gitignored; [`site_logins.env.example`](../../config/site_logins.env.example) committed) |

[`config/loader.py`](../../backend/src/findhome/config/loader.py) `load_all` parses every file, validates it against
[`config/schemas/<name>.schema.json`](../../config/schemas/profile.schema.json), validates every
`sites/*/site.yaml` (folders starting with `_` are templates), then runs cross-file checks: hard-filter keys exist
in the catalog for that kind, point categories exist, trip day types exist in the time model, mode priorities name
known providers, site `filter_map` keys exist in the catalog, site slugs match their folders, a site's `platforms`
name registered sites and an origin-only site is not `active`, search-area piece ids
are unique and their geometries valid, and (when `data/geo/zones.geojson` exists) zone ids in the search area and
the aliases exist. All errors are
collected and returned together. Keys the app no longer reads are **warnings**, never errors, so an older personal
file still loads: `ConfigBundle.warnings` ([`_warnings()`](../../backend/src/findhome/config/loader.py#L85)), shown by
`findhome config validate` and in `GET /api/config` and `POST /api/config/validate`. Today: a
`preferences.commute` group (the minutes to your points count in transport). [`config/models.py`](../../backend/src/findhome/config/models.py) gives typed
access after validation; the schemas are the source of truth.

[`config/store.py`](../../backend/src/findhome/config/store.py) keeps the active bundle in the API process and
reloads it when files change. An invalid edit leaves the last valid bundle active and exposes the errors on
`/health` and `/api/config`.

[`config/writer.py`](../../backend/src/findhome/config/writer.py) is the only code that writes config files. It
round-trips YAML with ruamel.yaml (comments and order kept, `null` written explicitly; inserted values are
styled like the hand-written files: small scalar lists and maps in flow style, `HH:MM` quoted, no anchors), validates the whole
config set on a temporary copy, and replaces the file atomically. `apply_ops` takes add / replace / remove
operations on a JSON pointer path; `write_text` replaces a whole file; `apply_site_ops` applies operations to a
`sites/<slug>/site.yaml` the same way (the pipeline page saves through it).

## Config hash

`config_hash` is a 16-character SHA-256 over the canonical JSON of the scoring files (profile, locations,
time_model, poi, search_area). `tags.yaml` (statuses and feedback tags) and `pet_rules.yaml` are not part of it: no
score reads them, so editing them keeps the scores. Every row in `scores` and `commute_results` stores the hash it was computed with. Reading
always uses the active hash, so changing a weight or a window makes old results invisible (stale) until
`scores recompute` or a new commute run.

## Locations: points, trips, windows

A **point** has an id, a category (defined in the same file with label, default weight, colour, icon), a label,
`address` or `coords`, an optional weight, notes, modes and one or more **trips**. Any number of points can share a
category: several workplaces, several partner homes, generic points.

The Locations editor suggests addresses while typing through `GET /api/geocode/suggest`
([`providers/suggest.py`](../../backend/src/findhome/providers/suggest.py): OpenRouteService autocomplete with
`ORS_API_KEY`, else Photon; never Nominatim, whose policy forbids autocomplete). Picking a suggestion saves both
`address` and `coords`, so the point does not depend on runtime geocoding.

The editor ([`pages/locations.ts`](../../frontend/src/app/pages/locations.ts)) opens on an **overview**: the list of
points and a map of all of them (click either to jump to a point's card, which glows for a moment). Each card has the
form on the left (Place, Scoring, Trips) and its own map on the right, sticky while the form scrolls (stacked above
it on narrow screens): [`fh-point-map`](../../frontend/src/app/components/point-map.ts), on the main map's style
(light or dark, the search area outlined, outside it greyed), movable and zoomable, the point a large standing pin in
its category colour inside a soft light, every other point a small blip with its name (click one to jump to it),
framed to centre the point with all the others in view (⟲ returns there). **Place on map** then a click on the map
sets the coordinates (the address is kept as typed). Each map is created when it first scrolls into view. Each trip
draws its windows on a 24-hour bar (arrive by violet, depart at cyan; a window over midnight, such as 18:00 → 03:00, is two pieces, to the end of the day and from its start: [`daySegments()`](../../frontend/src/app/pages/locations.ts)). A card whose point differs from the saved file
shows **unsaved**, and Save point only then; Saved otherwise.

**Geocoding** ([`providers/geocode.py`](../../backend/src/findhome/providers/geocode.py)) resolves points
without `coords` and listings without coordinates through `geocode_cache`. The query sent to Nominatim gets
`, Sverige` only when the address names no country (`sverige` / `sweden`). Hits are cached for
`cache.geocode_ttl_days`, misses for one day. `findhome geocode "<address>" [--refresh]` uses the same cached
path through `GET /api/geocode`.

A **trip** has a `direction` (`to_point` = home → point, `from_point` = point → home, `both`), `day_types`, and
either `windows` or `use_default_grid: true`. A trip may override the point's modes.

A **window** is `arrive_by` (be at the destination between `from` and `to`) or `depart_at` (leave between them),
with a `weight` and a `step_min`. Windows may cross midnight (`18:00` → `03:00`).
[`config/timegrid.py`](../../backend/src/findhome/config/timegrid.py) expands windows into slots counted in
minutes from midnight of the reference day, so `01:00` after midnight is minute 1500. The default grid adds its
`dense` sub-windows (e.g. 07:00-09:00 every 15 minutes).

## Commute matrix

The **Commute** card on the listing page (`POST /api/commute/compute`, `findhome commute`) computes every time window
of every trip of every point: hundreds of ResRobot calls for one listing. It is a manual check for a home you get
close to: no score and no filter reads `commute_results` (the minutes to your points come from the reach, see
[Scoring](#scoring)). The card counts the calls first (dry run) and asks before spending them.

[`domain/commute.py`](../../backend/src/findhome/domain/commute.py) `compute_listing`:

1. `plan_requests` expands enabled points × trips × directions × day types × slots × modes. Points without
   coordinates are reported (`missing_coords`; addresses starting with `TODO` are never geocoded); points farther
   than `prefilter.max_haversine_km_by_category` are skipped (`prefiltered`).
2. Each request picks a provider by `mode_priority` from
   [`providers/registry.py`](../../backend/src/findhome/providers/registry.py): the first enabled provider that
   has its key and supports the mode, else the haversine estimate.
3. Each sample is looked up in `routing_cache`. The key holds provider, mode, rounded origin and destination, and
   for time-dependent providers the day type, slot and arrive/depart kind. Identical keys within one run are
   requested once.
4. Provider calls respect the run budget (`budget.max_routing_calls_per_run`). After three consecutive errors a
   provider is replaced by the haversine estimate for the rest of the run. `dry_run` only counts unique calls and the
   Google cost estimate.
5. Samples are grouped per (point, direction, day type, window, mode) and stored with median, p90 (nearest
   rank), worst and spread (p90 − median) under the active config hash.

Sampled times use a reference date per day type: the next date on the preferred weekday that is not in
`skip_dates`, so timetable answers stay comparable between runs.

Providers: [`haversine.py`](../../backend/src/findhome/providers/haversine.py) (straight line × detour ÷ speed, +5
min wait for transit), [`osm.py`](../../backend/src/findhome/providers/osm.py) (OSRM drive, Nominatim geocoding,
1 req/s), [`resrobot.py`](../../backend/src/findhome/providers/resrobot.py) (transit; spaced at 90 % of `routing.resrobot.plan` or
`max_calls_per_minute`; a 429 or a per-minute `API_QUOTA` answer waits and is retried),
[`google.py`](../../backend/src/findhome/providers/google.py) (Routes API, minimal field mask),
[`ors.py`](../../backend/src/findhome/providers/ors.py) (OpenRouteService walking: directions and matrix).

## Points of interest

[`poi.yaml`](../../config/poi.yaml) lists categories with OSM tags (`key=value`, `a|b` alternatives, `key~regex`,
`key!=value`, `&` for conditions on one element; grammar in
[`providers/poi.py`](../../backend/src/findhome/providers/poi.py) `tag_filters`), a walking threshold
(`max_walk_min`), and the map blip (`icon`, `color`). `findhome geo fetch poi`
([`geo/build_poi.py`](../../backend/src/findhome/geo/build_poi.py)) fetches each category for the whole region
(one Overpass request per category) into `data/geo/poi/<category>.geojson`;
[`geo/store.py`](../../backend/src/findhome/geo/store.py) `load_poi` keeps an STRtree per category in
EPSG:3006. POIs reach the score through the house analysis and the `services` group (see Scoring). A target set can
take several categories: [`target_points()`](../../backend/src/findhome/zone/targets.py#L27) counts a place found in more
than one (a SATS is also a gym) once, under the last category listed. OpenStreetMap cannot tell a good shop from a kiosk:
you correct single places on the house page ([Excluded and chosen places](#excluded-and-chosen-places)).

[`domain/probe.py`](../../backend/src/findhome/domain/probe.py) gives the house page the nearest places per category by
walking minutes (5 straight-line candidates per category, one ORS matrix call for all of them, each pair cached in
`routing_cache`, haversine × detour as fallback) and one ResRobot itinerary per enabled point (first trip, its first
day type, the middle slot of its first window), cached by ~100 m origin cell. The map's test points that first used it
were removed (2026-11-20); the `probes` table of their saved points is kept but no longer used.

## Transit network

`findhome geo fetch transit` ([`geo/build_transit.py`](../../backend/src/findhome/geo/build_transit.py)) writes
`data/geo/transit/lines_<mode>.geojson` (one feature per line, both directions merged), `stations.geojson` and
`meta.json`. Sources follow `geo.yaml` `datasets.transit.order`: SL GTFS when `TRAFIKLAB_GTFS_KEY` is set (dominant
shape per route and direction, parent stations), else OSM route relations. Modes are metro, commuter_rail,
local_rail (Roslagsbanan, Saltsjöbanan), tram (incl. Tvärbanan, Lidingö- and Nockebybanan), train (regional),
bus and ferry; `classify` holds the line-number rules. A station serves the lines that pass within
`station_snap_m` of it (no timetables needed); platforms with the same name and mode are merged. Colours:
`transit_colours.yaml` per line, then OSM `colour`, then the mode default. Nothing here changes scores.

**Itinerary legs on the track.** ResRobot gives a ride as its stops (`passlist=1`), which drawn as straight lines
cut across blocks and water. [`dress_legs()`](../../backend/src/findhome/domain/probe.py#L318) maps each leg to the
saved line ([`TransitIndex.key_for()`](../../backend/src/findhome/geo/store.py#L176): the leg's ref, else without a
trailing letter) and [`leg_path()`](../../backend/src/findhome/geo/store.py#L185) draws it along that line:
- the line's way pieces are one graph (`_line_graph()`); pieces whose ends are within `GAP_M` (40 m) are joined;
- every stop, boarding and alighting included, joins each track within `TRACKS_M` (60 m) of the nearest one. The
  two directions are often separate pieces joined only at the termini, and a stop on the other direction would
  otherwise send the path to the end of the line and back;
- consecutive stops are joined by the shortest way along the track; a piece longer than `DETOUR` × straight
  + 300 m is drawn straight between its two stops; with less than half the pieces followed, the leg keeps its stops.

A bus leg the saved line cannot carry (its OSM track has gaps there: lines 501 and 509 around Solna, about one bus
leg in five) goes along the streets from stop to stop instead
([`_streets_through()`](../../backend/src/findhome/domain/probe.py#L289), `on_street`; a gap with no street stays
straight, and with fewer than half the gaps on the streets the leg keeps its stops). It is approximate: the walking
network, not the bus's own roads. An unfolded route in the Routes card says how each ride was drawn.

Walk legs (two points from ResRobot) follow the street network where it is mapped
([`street_path()`](../../backend/src/findhome/zone/house.py#L169), up to `STREET_MAX_M`). The drawn geometry is
stored with the cached itinerary (`DRESSED` version), so street routing runs once per itinerary. `on_track` and
`on_street` say which legs follow the real geometry; the maps leave out a walk leg that does not.

## Connectivity matrix

[`domain/connectivity.py`](../../backend/src/findhome/domain/connectivity.py) answers "how well connected is each zone to my points".
[`plan_origins()`](../../backend/src/findhome/domain/connectivity.py#L48) makes one transit request per origin × enabled point × trip
direction × window (the window's middle slot, the trip's first day type). `providers.yaml` `connectivity.origin`
chooses the origins:

- `stations` (default once `findhome zone centroids` has run): every zone's **connectivity centroids**, each station
  routed once from its own coordinate ([`plan_stations()`](../../backend/src/findhome/domain/connectivity.py#L80)), so the provider always
  finds a stop. Answers go to `centroid_commute`, and the zone values are derived from them.
- `zone`: one point inside each zone ([`plan()`](../../backend/src/findhome/domain/connectivity.py#L74),
  [`zone_origin()`](../../backend/src/findhome/domain/connectivity.py#L36)), written straight to `zone_commute`.

Nothing here changes scores.

**Connectivity centroids** ([`zone/centroids.py`](../../backend/src/findhome/zone/centroids.py), built by
[`build_centroids()`](../../backend/src/findhome/zone/centroid_build.py#L119) into `data/geo/centroids/`). `zone.yaml`
`centroids.strategy` chooses how:

- `stops` (default): [`stop_cover()`](../../backend/src/findhome/zone/centroids.py#L94) places the fewest free circles
  of `range_m` (radius) so that every bus, tram, train, metro and ferry stop of the region lies in one; no stop is left
  out. Candidate centres are every stop and the two centres of the circles through each pair of nearby stops; a greedy
  pass takes the most uncovered stops, then each circle is re-centred on the smallest circle around its stops. A
  circle is `rail` when one of its stops has a rail line, else `bus`. A zone uses every circle within `walk_min` of it.
  With `range_m: 200` that is 1,201 centroids for the 4,576 stops.
- `homes`: per zone and group (rail, bus), [`cover()`](../../backend/src/findhome/zone/centroids.py#L50) picks the
  fewest stations that put `coverage` of the zone's homes within `walk_min`, each adding at least `min_gain`; a group
  with nothing near keeps one reference station ([`select()`](../../backend/src/findhome/zone/centroids.py#L75)).

Every home keeps its walk time to each of its zone's centroids (up to `max_walk_min`).

```mermaid
flowchart LR
  C[centroids: stations + homes' walks] --> P[plan_stations: station × point × window]
  P --> J[run: ResRobot from each station once]
  J --> CC[(centroid_commute)]
  CC --> D[derive: per home, best walk + transit over its stations]
  C --> D
  D --> ZC[(zone_commute: home-weighted zone value)]
  D --> ZP[(zone_pattern: rail / bus share, best stations, walk and transit medians)]
```

| Step | Code |
|---|---|
| origin choice, plan, refresh job then derive | [`origin_kind()`](../../backend/src/findhome/api/routers/connectivity.py#L61), [`derive_zones()`](../../backend/src/findhome/api/routers/connectivity.py#L81) |
| the comparison pass (pure) | [`derive()`](../../backend/src/findhome/domain/connectivity_derive.py#L36) |
| rerun the pass on stored answers | `POST /api/connectivity/derive` |

The **comparison pass** runs after every station refresh, also one cut short. For each zone and route, every home
takes its best start: walk to the station + transit from it. The zone value is the home-weighted mean of those bests.
The route is `failed` when no home reaches a station with an answer, and `estimated` when most bests use estimates.
The pattern records where the best trips start (rail or bus station, the winning stations) and what they ride near
the zone (`modes`: the first ride outbound, the last ride on the way back, from the trip's legs, stored as
`zone_mode`). A trip from a bus stop may walk on to the metro, so only `modes` says whether a bus beats a nearby
metro. It also records the walk and transit medians. `GET /api/zone/{id}/centroids` returns them for the zone view.

[`run()`](../../backend/src/findhome/domain/connectivity.py#L225) is a background job in the API (`POST /api/connectivity/refresh`,
`findhome connectivity refresh`; one at a time, cancellable). It uses the transit provider, `routing_cache` and the
reference dates of the commute matrix, stops at `connectivity.max_calls_per_run`, and writes every route as soon as
it is known (to `centroid_commute` or `zone_commute`) under `inputs_hash` (canonical hash of `locations.yaml` + `time_model.yaml`, so
search-area or weight edits keep the matrix). A locations or time-model edit changes the hash, but not the
`routing_cache` keys (provider, coordinates, day type, slot): before the matrix is read and before a refresh,
[`restore()`](../../backend/src/findhome/api/routers/connectivity.py#L94) gives every planned route that has no row
under the new hash its cached answer, or its failed status for a known unroutable point, in bulk and without a call
([`restore_rows()`](../../backend/src/findhome/domain/connectivity.py#L133); also `POST /api/connectivity/restore`).
A renamed point or category therefore keeps the whole map; a moved or added point, or a changed window, leaves only
its own routes missing, and the refresh calls only for those. Storage goes through the
[`ConnectivityStore`](../../backend/src/findhome/db/connectivity_repo.py#L49) protocol
([`PgConnectivityStore`](../../backend/src/findhome/db/connectivity_repo.py#L100) in the API, an in-memory store in tests).

A refresh has a **scope** ([`parse_scope()`](../../backend/src/findhome/domain/connectivity.py#L94)): `missing`, `estimates`, `failed`,
`stale` or `all`; the default is missing + estimates. [`decide()`](../../backend/src/findhome/domain/connectivity.py#L114) chooses per
route, and the cost preview (`GET /api/connectivity/plan`) uses the same function:

```mermaid
flowchart TD
  R[planned route] --> S{stored row?}
  S -- ok --> ST{stale and scope has stale?}
  ST -- no --> K[skip]
  ST -- yes --> CALL
  S -- estimated / failed --> IN{status in scope?}
  IN -- no --> K
  IN -- yes --> F
  S -- none --> M{scope has missing?}
  M -- no --> K
  M -- yes --> F{zone point known unroutable?}
  F -- yes --> FAIL[mark failed, no call]
  F -- no --> C{cache entry usable?}
  C -- yes --> CACHE[use cache]
  C -- no --> CALL[provider call]
```

| Step | Code |
|---|---|
| per-route decision | [`decide()`](../../backend/src/findhome/domain/connectivity.py#L114) |
| zone end of a request (where `SVC_LOC` applies) | [`zone_side()`](../../backend/src/findhome/domain/connectivity.py#L109) |
| unroutable point: stored once, its other routes fail without a call | [`except LocationNotFound`](../../backend/src/findhome/domain/connectivity.py#L287), table `provider_failure` |
| ResRobot error body → typed error | [`_error()`](../../backend/src/findhome/providers/resrobot.py#L165) |

The job **never falls back to estimates on its own**. An unroutable zone point is the zone's problem, not the
provider's, so it never pauses the job. Three other provider errors in a row
([`consecutive >= MAX_CONSECUTIVE_ERRORS`](../../backend/src/findhome/domain/connectivity.py#L300)) follow
`providers.yaml` `connectivity.on_provider_failure`: `ask` pauses until `POST /api/connectivity/decision` (the
Connectivity mode shows a dialog; its "don't ask again" writes the policy), `continue` keeps calling, `estimate`
fills the rest of the run with tagged straight-line estimates.

```mermaid
stateDiagram-v2
  [*] --> running: refresh(scope)
  running --> paused: 3 provider errors, policy ask
  paused --> running: continue / estimate
  paused --> stopped: stop
  running --> stopped: budget, cancel, error
  running --> done
```

| State handling | Code |
|---|---|
| job state, pause and answer | [`JobState`](../../backend/src/findhome/domain/connectivity.py#L158), [`ask()`](../../backend/src/findhome/domain/connectivity.py#L196), [`JobState.decide()`](../../backend/src/findhome/domain/connectivity.py#L189) |
| endpoints (matrix, routes, plan, refresh, decision, cancel) | [`api/routers/connectivity.py`](../../backend/src/findhome/api/routers/connectivity.py#L54) |

Every planned route has a **status**, derived in one place
([`route_status()`](../../backend/src/findhome/domain/connectivity_status.py#L23)): `cached` (answered, younger than
`cache.routing_ttl_days`), `stale` (answered longer ago; still used, refreshed only with the `stale` scope),
`estimated`, `failed` (with its reason), `missing`, `pending` (missing while a refresh runs). `zone_commute.status`
stores ok / estimated / failed and `fetched_at` the provider's answer time; `GET /api/connectivity` returns the
counts, `GET /api/connectivity/routes` the filtered, paged list.

[`aggregate()`](../../backend/src/findhome/domain/connectivity.py#L345) gives per zone the window-weighted minutes per point and the
point-weighted mix (point weights as in the commute score); the matrix endpoint returns it with and without
estimates (`zones`, `zones_real`) and lists the zones with only failed routes. `GET /api/connectivity/minutes`
returns the same aggregate for one **travel period** (`?window=day_type|window_label`, both directions together,
[`period_key()`](../../backend/src/findhome/domain/connectivity.py#L328)) or for every period, plus the periods there
are with the points timed in each ([`periods()`](../../backend/src/findhome/domain/connectivity.py#L333)) and the
points; the Area mode's reach pieces read it.

## Zones and the search area

**Zones** are SCB RegSO 2025 statistical areas (CC0) of the municipalities in `geo.yaml` (263 for the 9 around
Stockholm), grouped by Stockholm's stadsdelsområden from OSM. `findhome geo fetch zones`
([`geo/build_zones.py`](../../backend/src/findhome/geo/build_zones.py)) downloads them, simplifies them and writes
`data/geo/zones.geojson` (gitignored), and seeds `area_aliases.yaml` from OSM place names when it is empty.
[`load_zones()`](../../backend/src/findhome/geo/store.py) repairs invalid outlines (a self-touching ring in the
source data) with [`polygonal()`](../../backend/src/findhome/geo/crs.py), so unions over many zones (a whole-region
search area, the analysed region) do not fail; the area compiler repairs drawn shapes and erasers the same way.
[`geo/store.py`](../../backend/src/findhome/geo/store.py) loads the file once per process (reloaded when it
changes) with an STRtree. Geometry runs in SWEREF 99 TM (EPSG:3006, metres) through
[`geo/crs.py`](../../backend/src/findhome/geo/crs.py); files and the API use WGS84.

The **search area** (`search_area.yaml`) is a list of pieces: `zones` (RegSO ids; a reach piece also keeps its rule), `shape` (a GeoJSON polygon
from the brush, lasso, circle or polygon tool) and `eraser` (cuts every other piece), each with a weight 0..1, plus
`buffer_m`. [`geo/area.py`](../../backend/src/findhome/geo/area.py) `compile_area` unions each piece, removes the
erasers and caches the result per content and zones file; `area_eval(lat, lon)` returns inside, the distance to
the nearest piece, the depth inside, the per-piece contributions and the score
`max(weight × falloff)`, where the falloff is 1 inside and falls linearly to 0 at `buffer_m` outside. The Area
mode edits the pieces and saves them through the config writer. Its Zones bubble has **Select all N zones**
(every mapped zone into the zone piece, then the Zones tool, so a click on the map removes an unwanted one) and
**Clear zones**.

A **reach piece** is a zones piece (`source: reach`) that follows a rule saved with it
([`AreaReach`](../../backend/src/findhome/config/models.py#L244), `reach: {from, max_min, window, exclude_estimates}`):
the zones within `max_min` minutes of transit from one point or the weighted mix (`from: weighted`), in one travel
period (`window`; absent: every period, weighted), optionally without straight-line estimates. The **Reach** tool adds
one; its rule is set on its card in Area pieces (From chips, Travel period, Within slider, Exclude estimates), which
also shows how many zones are within, farther, or have no minutes (left out). The zone list is computed in the
browser from the Connectivity matrix and saved like any zones piece, so the server and the scoring only see zone ids.
When the matrix changes later, the card counts the zones that differ and **Re-apply** recomputes them. **Trim other
pieces** unticks the farther zones in the manual zone pieces; clicks of the Zones tool go to a manual zone piece, never
to a reach piece.

```mermaid
sequenceDiagram
  participant U as You
  participant A as AreaMode
  participant API as GET /api/connectivity/minutes
  participant C as config writer
  U->>A: Reach tool, + Reach piece / change the rule
  A->>API: ?window=period (once per period)
  API-->>A: zone minutes per point and mix, periods, points
  A->>A: reachSplit(zones, minutes, rule) → within / farther / no data
  A->>A: piece.zones = within (draft, painted on the map)
  U->>A: Save area
  A->>C: PATCH search_area pieces (zones + reach rule)
```

| Step | Code |
|---|---|
| Add a piece, change its rule | [`addReach()`](../../frontend/src/app/pages/map/area-mode.ts#L427), [`setReach()`](../../frontend/src/app/pages/map/area-mode.ts#L433) |
| Load the minutes of a period | [`ensureMinutes()`](../../frontend/src/app/pages/map/area-mode.ts#L450), [`minutes()`](../../backend/src/findhome/api/routers/connectivity.py#L147) |
| Split the zones by the rule | [`reachSplit()`](../../frontend/src/app/pages/map/area-reach.ts#L17), [`applyPendingReach()`](../../frontend/src/app/pages/map/area-mode.ts#L459) |
| Counts on the card | [`reachStats`](../../frontend/src/app/pages/map/area-mode.ts#L254) |
| Trim the manual zone pieces | [`trimOthers()`](../../frontend/src/app/pages/map/area-mode.ts#L485) |

`POST /api/area/brush` turns a painted stroke
into a polygon (buffered in metres, unioned with or cut from a base piece). Agents read the area with
`findhome area show` and the history digest's Search area section.

## Walking network and timetable data

Two local datasets feed the zone analysis. Both are built by `findhome geo fetch <dataset>` into `data/geo/`
(gitignored) and need no API call at query time.

```mermaid
flowchart LR
  O[Overpass: highway ways, one request per kommun] --> NB[build_network]
  G[sl.zip, GTFS Regional Static] --> TB[build_timetable]
  R[OSM route relations, raw transit answers] -. no GTFS key .-> TB
  NB --> NF[network/kommun.json.gz: nodes + edges, EPSG:3006]
  TB --> SF[timetable/stops.json: lines per stop]
  TB --> DF[timetable/departures.json: per stop, line, day kind and hour]
  NF --> NL[load_network: networkx graph per mode]
  SF --> TL[load_timetable: TimetableIndex]
  DF --> TL
```

| Step | Code |
|---|---|
| walk / bike access per way (`geo.yaml` `datasets.network`) | [`access()`](../../backend/src/findhome/geo/build_network.py#L38) |
| split ways at shared nodes into edges | [`edges_from_ways()`](../../backend/src/findhome/geo/build_network.py#L49) |
| fetch per kommun, raw answers reused for `refresh_days` | [`build_network()`](../../backend/src/findhome/geo/build_network.py#L86), [`geo/overpass.py`](../../backend/src/findhome/geo/overpass.py) |
| merged graph of several kommuner, nearest node | [`load_network()`](../../backend/src/findhome/zone/network.py#L78), [`Network`](../../backend/src/findhome/zone/network.py#L25) |
| services per date (`calendar` + `calendar_dates`), reference dates | [`active_services()`](../../backend/src/findhome/geo/build_timetable.py#L51), [`reference_dates()`](../../backend/src/findhome/geo/build_timetable.py#L69) |
| lines per stop, departures per hour (streams `stop_times`) | [`from_gtfs()`](../../backend/src/findhome/geo/build_timetable.py#L82) |
| fallback without a GTFS key: lines per stop only | [`from_osm()`](../../backend/src/findhome/geo/build_timetable.py#L126) |
| query side: stops near a point, lines, departures | [`TimetableIndex`](../../backend/src/findhome/geo/store.py#L292), [`load_timetable()`](../../backend/src/findhome/geo/store.py#L330) |

**Network.** A way is walkable when its `highway` class is in `datasets.network.walk` (or `foot=yes`), and cyclable
when it is in `bike`, or in `bike_if_allowed` with `bicycle=yes|designated`. `foot=no`, `bicycle=no` and
`access=no|private` remove it. Each edge joins two junctions or dead ends and keeps its geometry, so a heatmap can
draw it. Buildings are not obstacles: the ways already go around them. One-way streets are ignored, including for
cycling. Ways crossing a municipal border are in both files and merge by OSM node id.

**Timetable.** The GTFS source reuses the transit layer's `sl.zip` (no second download). The weekday reference date
is the first Tuesday with service from today; Saturday and Sunday likewise. Departures after midnight (`25:10`) fold
into hour 1. Without `TRAFIKLAB_GTFS_KEY` the stops come from the OSM route relations: they have lines, but no
names and no departures (`departures_at()` returns `None`).

## Zone analysis

The zone analysis studies one zone up close. [`config/zone.yaml`](../../config/zone.yaml) holds the walking and
cycling speeds, per-highway speed factors (stairs), the cutoff, the legend bins and the **target sets**: what a
heatmap measures the walk to, as stops by transit mode (timetable) and/or POI categories (`poi.yaml`, checked by the
loader). It is not in the config hash: nothing here changes scores.

```mermaid
sequenceDiagram
  participant C as client (UI, CLI)
  participant R as GET /api/zone/{id}/heatmap
  participant DB as zone_heatmap
  participant A as zone/analysis.py
  participant H as zone/heatmap.py
  C->>R: sets=rail,bus mode=walk neighbours=0
  R->>DB: payload for (zone, mode, sets, neighbours, version)?
  alt cached
    DB-->>R: payload
  else
    R->>A: heatmap() in a worker thread
    A->>A: extent, network, targets, homes
    A->>H: compute(network, extent, targets, params, homes)
    H-->>A: seconds per segment and set, summary
    A-->>R: GeoJSON segments + summary
    R->>DB: store
  end
  R-->>C: payload (cached: true/false)
```

| Step | Code |
|---|---|
| focus (zone, optional neighbours) and search area (focus + reach) | [`extent()`](../../backend/src/findhome/zone/extent.py#L29), [`neighbours()`](../../backend/src/findhome/zone/extent.py#L22) |
| target points per set | [`target_points()`](../../backend/src/findhome/zone/targets.py#L27) |
| homes: residential buildings weighted by floors (`geo fetch buildings`) | [`homes_from_elements()`](../../backend/src/findhome/geo/build_buildings.py#L44), [`load_homes()`](../../backend/src/findhome/zone/homes.py#L13) |
| one Dijkstra per set from a virtual source, cutoff, segment times, summary | [`compute()`](../../backend/src/findhome/zone/heatmap.py#L127) |
| cache key: datasets' meta, zone.yaml, POI file times | [`version()`](../../backend/src/findhome/zone/analysis.py#L63) |
| endpoints: zone at a point, facts, lines, targets, heatmap | [`api/routers/zone.py`](../../backend/src/findhome/api/routers/zone.py#L33) |
| lines at the zone's stops (and the neighbours') with departures per hour | [`lines()`](../../backend/src/findhome/zone/analysis.py#L188) |

[`compute()`](../../backend/src/findhome/zone/heatmap.py#L127) works on the network inside the search area. Every target snaps to its nearest
node (at most `snap_max_m`), and the snap walk is the weight of its edge from the virtual source. Edge time is
`length / (speed × factor)`. A segment's time is the mean of its two end nodes, and is missing when an end is
beyond the cutoff. The summary per set (and `any`, the nearest of all sets) is weighted by homes inside the focus.
Each home snaps to the network and adds its snap walk: median, p90, share within 5 and 10 minutes, share reached.
Without the buildings dataset, every network node inside the focus counts once (`homes_source: network`).
`findhome zone heatmap <zone id> --sets rail,bus` prints the summary.

### Zone indices

Every zone has three indices from 0 to 100:
- **transport**: walking access to rail and bus, coverage, lines and departures; per time window and as a
  window-weighted average (the main value);
- **services**: everyday services within walking distance, without transit;
- **combined**: the weighted mean of named parts (`zone.yaml` `combined.parts`, today transport 0.5 and
  services 0.5), per window and averaged.

Each component maps a measured value linearly from its `zero` to its `full` threshold, so a zone's value does not
depend on the other zones. The map colours zones by percentile among the computed zones.

**Services.** Per service set (`indices.services.sets`) there are two parts:
- **proximity**: the home-weighted median walk to the nearest target, from `zero` to `full` minutes;
- **choice**: the home-weighted median number of targets within `choice.within_min`, from 0 to `choice.full`.

They mix as `proximity × (1 − choice.weight) + choice × choice.weight`. A set with nothing within the cut-off has
proximity 0. Sets weigh the highest `poi.yaml` weight among their categories (the gym set takes `gym` and `sats`),
so `poi.yaml` is part of the inputs version.

```mermaid
flowchart LR
  EG[ExtentGraph: zone network + homes] --> HT[heatmap: rail, bus] --> A[rail access, bus access, coverage]
  EG --> R[reach search from homes, access_min] --> ST[stops within reach]
  ST --> W[per window: lines with a departure, departures/h at the 3 busiest stops]
  A --> I[transport per window]
  W --> I
  I --> AV[window-weighted average]
  EG --> HS[heatmap: services sets] --> PX[proximity per set]
  EG --> CW[cut-off search from each target] --> CH[choice per set]
  PX --> SV[services: weighted by poi.yaml]
  CH --> SV
  AV --> CB[combined: parts × weights]
  SV --> CB
```

| Part | Measured as | Code |
|---|---|---|
| `rail_access`, `bus_access` | home-weighted median walk (minutes) to the set | [`measure()`](../../backend/src/findhome/zone/measure.py#L66) |
| `coverage` | share of homes within 5 min of any stop | [`measure()`](../../backend/src/findhome/zone/measure.py#L66) |
| `lines`, `frequency` | per window, at the stops within `access_min` of a home; rail lines count 3 | [`reachable_stops()`](../../backend/src/findhome/zone/measure.py#L18), [`window_counts()`](../../backend/src/findhome/zone/measure.py#L35) |
| services proximity, choice | median walk per set; median count within `choice.within_min` | [`choice_median()`](../../backend/src/findhome/zone/measure.py#L57), [`counts_within()`](../../backend/src/findhome/zone/heatmap.py#L106) |
| set score, services index | the mix above, then the weighted mean of the sets | [`service_set_score()`](../../backend/src/findhome/zone/indices.py#L71), [`services_score()`](../../backend/src/findhome/zone/indices.py#L87), [`set_weights()`](../../backend/src/findhome/zone/analysis.py#L205) |
| combined | weighted mean of the parts with a value | [`combined()`](../../backend/src/findhome/zone/indices.py#L103) |
| scoring and weights | missing components are left out and weights renormalise | [`score()`](../../backend/src/findhome/zone/indices.py#L28), [`indices()`](../../backend/src/findhome/zone/indices.py#L115) |

Each index comes with a **derivation**: rows of measured input → score 0..1 × weight. The UI shows it under
"How is this calculated?". The payload also has `services_detail` (walk, choice, weight and score per set) and
**POI density** per services set: the count inside the zone, per 1,000 home units (buildings weighted by floors,
`density.per_homes`) and per km² ([`density()`](../../backend/src/findhome/zone/analysis.py#L216)).

Without GTFS departures, `frequency` is missing and `lines` counts every line at the reachable stops.
`GET /api/zone/region` returns the analysed area (the union of all zones, simplified to ~20 m) and a mask
of everything outside it. [`GET /api/area/region`](../../backend/src/findhome/api/routers/geo.py#L142) returns the
**boundary** the house maps draw: the saved search area (the union of its pieces, simplified to ~20 m) and its mask, or
the analysed area while no search area is defined (`source`: `search_area` or `zones`).
`GET /api/zone/{id}/indices` computes a zone once per inputs version (a few seconds) and stores it in `zone_index`.
`GET /api/zone/indices?window=` returns every stored zone's transport, services and combined values and its density
values, each with a percentile ([`all_indices()`](../../backend/src/findhome/api/routers/zone.py#L40),
[`percentiles()`](../../backend/src/findhome/zone/analysis.py#L269)). The window applies to transport and combined. `findhome zone indices --all` fills the
cache; it makes no API calls.

### House analysis

A listing is measured from its **exact address** with the same engines and formulas as its zone, so the house and
the zone compare line by line. The datasets are local and nothing calls an API.

```mermaid
flowchart TD
  A[listing lat/lon] --> X[house extent: the zone under the point,<br/>a circle of the walking reach]
  X --> EG[ExtentGraph, no homes]
  T[targets per set: zone.yaml house.sets] --> D
  EG --> D[one Dijkstra from the address<br/>times + node paths, cut-off house.cutoff_min]
  P[(your exclusions, choices)] --> D
  D --> W[per set: nearest target or your choice, minutes, metres,<br/>path geometry, count within choice.within_min]
  D --> ST[stops within access_min → lines, departures per window]
  W --> IX[indices(): transport without coverage,<br/>services, combined]
  ST --> IX
  D --> SW[walk to each centroid station of the zone]
  IX --> C[(listing_location)]
  W --> C
  SW --> C
```

| Step | Code |
|---|---|
| extent around the address | [`house_extent()`](../../backend/src/findhome/zone/house.py#L72) |
| walks, paths, counts and the nearby targets for the map (`nearby`) | [`walk_paths()`](../../backend/src/findhome/zone/house.py#L99) (edge geometry from `Network.edges[idx]`, reversed when stored the other way) |
| house indices, stops, station walks | [`house_analysis()`](../../backend/src/findhome/zone/house.py#L242), [`station_walks()`](../../backend/src/findhome/zone/house.py#L204) |
| cache version: zone inputs, poi.yaml, centroids, coordinates | [`version()`](../../backend/src/findhome/zone/house.py#L219) |

`GET /api/listings/{id}/location` ([`location()`](../../backend/src/findhome/api/routers/house.py#L119)) serves the cached payload
([`house_payload()`](../../backend/src/findhome/api/routers/house.py#L52); computed in a few seconds when missing) and adds what depends on stored rows:
- **station estimate** per point ([`estimates()`](../../backend/src/findhome/zone/house.py#L332)): for each trip window, the cheapest
  `walk(home → station) + centroid_commute(station → point)`; then the window-weighted mean. Without station rows,
  the zone's `zone_commute` value is used; without that, "not computed";
- the zone's indices and percentiles (`zone_index`, computed when missing);
- **insight lines** ([`insights()`](../../backend/src/findhome/zone/house.py#L472)): each set's walk against the zone median, and each point's minutes (the
  exact route when computed, else the estimate: the reach's minutes) against the zone and as "better than N % of zones".

`POST /api/listings/{id}/transit` ([`transit()`](../../backend/src/findhome/api/routers/house.py#L200)) is the only call that uses ResRobot. It is triggered
by the two buttons of the Routes card (one per tab): `which=points` for your points
([`point_destinations()`](../../backend/src/findhome/domain/probe.py#L134)), `which=services` for the place walked to of each service set (the nearest, or your choice), reached on a
weekday at `house.services_depart` (`all`, the default, does both). Itineraries go through [`trips_to()`](../../backend/src/findhome/domain/probe.py#L234) and are cached in `routing_cache` per ~100 m
cell, like the house page's. ResRobot answers several departures around the slot's time:
[`parse_itinerary()`](../../backend/src/findhome/providers/resrobot.py#L225) keeps the one the slot asks for (arrive by:
the last arriving in time; depart at: the first leaving after) and, with more than one, every departure in time
order as `options`, `chosen` naming that one; [`dress_itinerary()`](../../backend/src/findhome/domain/probe.py#L307)
draws them all, and `departures` counts them. The Routes card steps through them; the scores use the chosen one. With `dry=true` it returns only the counts:
`calls`, not yet cached ([`uncached_trips()`](../../backend/src/findhome/domain/probe.py#L156)), and `single`, cached
before the departures were kept, with their own only
([`single_departure()`](../../backend/src/findhome/domain/probe.py#L162)). With `refresh=true` (the Routes card's
buttons) those single-departure routes are asked again ([`trips_to()`](../../backend/src/findhome/domain/probe.py#L234)
`refresh_single`), one call each, and count in `calls`; without it they are served as cached.
`POST /api/listings/{id}/transit/later?trip=<point id or service:<set>>`
([`transit_later()`](../../backend/src/findhome/api/routers/house.py)) extends one cached route: one ResRobot call for the
departures leaving after the last one kept ([`later_departures()`](../../backend/src/findhome/domain/probe.py)). The new
ones join `options` in `routing_cache`, whose expiry stays, so homes in the same ~100 m cell get them too. `chosen` does
not change, nor do the scores. `findhome listings location --all` warms the cache for every listing.

### Excluded and chosen places

Two corrections apply to the services of a home (`indices.services.sets`), never to stops, lines or commutes:

| Correction | Applies to | Effect |
|---|---|---|
| **Exclude** (`service_exclusions`) | every home and every set | the place counts for nothing; the next nearest takes over; the choices of it are deleted |
| **Use this one** (`service_choices`) | one home and one set | the walk, the score and the transit route go to that place; the count within `choice.within_min` stays |

Both name the place by its OpenStreetMap id. A chosen place that is no longer listed leaves the nearest in place. Zone
indices and heatmaps count every place, excluded or not.

The corrections stay out of [`version()`](../../backend/src/findhome/zone/house.py#L219): the payload records the places it
counted (`place_ids`), those it left out (`excluded_ids`) and its `choices`, and
[`FRESH_SQL`](../../backend/src/findhome/service_places.py) compares them with the tables wherever a stored analysis is
read. An analysis computed from older corrections is therefore never used, whatever the order of the writes.

```mermaid
sequenceDiagram
  participant UI as House page
  participant API as routers/services.py
  participant DB
  participant Q as queue (service_places.py)
  UI->>API: exclude, restore or choose a place
  API->>DB: save the correction (committed)
  API->>Q: the other homes with the place within reach
  API->>DB: this home: analysis and score
  API-->>UI: how many others are updating
  UI->>API: GET location and listing again
  Q->>DB: refresh_listings, one home at a time
```

The queue ([`queue_refresh()`](../../backend/src/findhome/service_places.py)) lives in the API process. Homes it had left at a
restart are found by Recompute (`new`), since their analysis is not current.

### Listing statistics per zone

`GET /api/zone/stats` ([`listing_stats()`](../../backend/src/findhome/api/routers/zone.py#L75)) places each
listing that passes the filters in its zone. The filters are pipeline statuses; seen on the site (`active` = seen
within `active_days`, `gone`, `all`); passing or rejected by the hard filters; posting date (Qasa
`attributes.publishedAt`); first-seen date; and rent, size and rooms ranges. They are built by
[`where_sql()`](../../backend/src/findhome/domain/listing_stats.py#L35).
[`zone_stats()`](../../backend/src/findhome/domain/listing_stats.py#L69) returns per zone `n`, `per_km2` and,
from `min_n` listings (default 3), the median, p25 and p75 of rent, rent per m², size and rooms. The response also
lists the counted listings' points for the density heatmap. There is no price history table: price over time
comes from filtering on posting dates.

## Scoring

[`domain/scoring.py`](../../backend/src/findhome/domain/scoring.py) `score_listing`:

- Hard filters from the listing kind's profile gate the listing. Any failure gives `total = null` and lists the
  reasons in `rejected_by`. `pet_status_exclude` defaults to `["no"]`; the pet status itself is decided at ingest
  ([pets.md](pets.md)), and `cat_suitability` reads `pet_status_score` (`conflict` defaults to 0.4). A sleeping alcove adds one room only when
  `accept_sovalkov` is true. `max_commute_min_by_category` reads the reach's minutes per point (below: exact routes
  when computed, else the free estimate): a listing is rejected when every point of the category is farther than the
  limit, and the reason says when an estimate decided it (`max_commute_min_by_category.work (estimate)`). Without a
  house analysis there are no minutes and the limit is not judged
  ([`reach_by_category()`](../../backend/src/findhome/domain/scoring.py#L77)).
  `move_in_to` rejects a later move-in; `move_in_from_slack_days` (unset: any earlier date passes) rejects a move-in
  more than that many days before `move_in_from` (`move_in_from_slack`). Both judge the first day you could move in
  ([`move_in_date()`](../../backend/src/findhome/domain/move_in.py#L33)): **today** when the home is available now, that
  is when the ad's words say so (`attributes.move_in_raw`: "Nu", "snarast", "omgående") or its start date has passed,
  else its date. "Now" is never stored as a date; the stored scores keep the answer of the day they were computed,
  until the listing is refreshed or the scores recomputed. An unknown move-in passes (it is a listing
  issue, not a rejection). Candidates colours the date green inside the window, amber before it within the slack,
  red outside. The slack is a database filter only: browser searches send no date, so changing it needs no scan.
- **space** blends a size ramp (`min_size_m2` → `ideal_size_m2`) with a rooms ramp (`min_rooms_rok` →
  `ideal_rooms_rok`, weight `rooms_weight`, 0.3) when `ideal_rooms_rok` is set and the rooms are known, so a one-room
  flat scores below a two-room one of the same size ([`_space()`](../../backend/src/findhome/domain/scoring.py#L99)).
- Each enabled preference group returns a 0..1 score or `None` when its data is missing (for example cost while
  `max_rent_sek` and `ideal_rent_sek` are unset). The total is the weighted mean of the groups that returned a
  score. Groups: cost, space, cat_suitability, building_comfort,
  contract_availability, area (the area function's score; its breakdown keeps the contributions), transport and
  services ([`_transport()`](../../backend/src/findhome/domain/scoring.py#L199),
  [`_services()`](../../backend/src/findhome/domain/scoring.py#L216)), and
  neighbourhood ([`_neighbourhood()`](../../backend/src/findhome/domain/scoring.py#L169)).
- **transport** is the home's transport score / 100, **services** the home's services score / 100, both from the
  house analysis. The home transport score blends access with **reach**, the transit minutes to your points
  ([`house_scores()`](../../backend/src/findhome/zone/house.py#L420)):
  `transport = (1 − w) · access + w · reach`, with `zone.yaml` `house.reach` (`weight 0.6`, `good_min 20`,
  `bad_min 60`). Per point, [`pick_minutes()`](../../backend/src/findhome/zone/house.py#L387) takes the first source
  that has minutes: a cached house itinerary (`routing_cache` `resrobot-trip|…`, the routes to your points), then the
  Connectivity estimates (walk to a station + `centroid_commute`, else the zone's
  `zone_commute` row). The last two mark the score **estimated**: `breakdown.transport.estimated`, and an orange dot
  next to the value in the UI. [`house_scores_for()`](../../backend/src/findhome/api/routers/house.py#L99) computes
  them from caches only and stores them in `listing_location.payload.scores`, on `GET .../location`, after
  `POST .../transit` and on every `scores recompute`. `house.reach` is in `NOT_HASHED`
  ([`zone/analysis.py`](../../backend/src/findhome/zone/analysis.py)): editing it needs a recompute, not a new analysis.
- **No double counting.** The minutes to your points count once, in transport's reach; there is no commute group, and
  the Commute table (`commute_results`) is never read by a score or a filter. While transport or services is on,
  neighbourhood returns `None`.
- **neighbourhood** (off by default) combines three 0-100 parts: the home's services score, the home's transport
  score and the zone's services index, by default `house_services 0.5, house_transport 0.3, zone_services 0.2`;
  missing parts renormalise. Scoring reads only cached values
  ([`location_for()`](../../backend/src/findhome/rescore.py#L38)). A listing whose house analysis is still missing gets
  `None` for these groups; a listing outside every zone gets `None` with "outside the analysed zones", so these groups
  do not count in its mean. Breakdowns carry the derivation rows (`detail`; per-point rows are `sub` rows, shown but
  not added).
- With a search area defined, a listing whose area score is 0 (beyond the buffer) is rejected with
  `outside_search_area`, and the text filters `areas_include` / `areas_exclude` are not used. A listing without
  coordinates is not rejected: the area group is `None` (`area_unknown`). `scores recompute` geocodes up to 60
  listings without coordinates per run from `address_raw` (cached) before scoring.
- A disabled listing kind (`buy` today) is rejected with `kind_disabled.<kind>`.

### When a listing is scored

[`rescore.py`](../../backend/src/findhome/rescore.py) holds the scoring of stored listings for every caller. Two
entry points:
- [`score_listings()`](../../backend/src/findhome/rescore.py#L87) scores from what is stored (a browser scan's import,
  a status check that changed the rent, exact routes to your points);
- [`refresh_listings()`](../../backend/src/findhome/rescore.py#L184) first brings the listings up to date
  ([`refresh_rows()`](../../backend/src/findhome/rescore.py#L143)): coordinates when missing (Nominatim, cached, at
  most 60 per call), the house analysis of the listings that pass the hard filters and have none for the current
  inputs (local data, 1-2 s each; [`passes()`](../../backend/src/findhome/rescore.py#L113) judges on the listing's own
  data, so a rejected home never costs an analysis), then the score of every one. A listing whose analysis cannot
  be computed (outside every zone, missing data) is scored without it.

```mermaid
flowchart LR
  BS[browser scan import] -->|score_listings| SC[(scores)]
  ST[status check: rent changed] -->|score_listings| SC
  TR[POST .../transit which=points] -->|house_scores_for, score_listings| SC
  SS[scripted scan: new, changed] -->|refresh_listings| RF
  DA[details: page post, quoted values] -->|refresh_listings| RF
  DS[details by script] -->|refresh_listings| RF
  RC[Recompute: new / active / all] -->|refresh_rows| RF
  SP[service excluded or restored: homes near it] -->|refresh_listings| RF
  RF[geocode → analysis of passing homes → score] --> SC
```

| Moment | Code |
|---|---|
| Scripted scan (it reads the pages itself) | [`scan_site()`](../../backend/src/findhome/scanning/runner.py#L196) |
| A details page post, the agent's quoted values | [`raw_detail()`](../../backend/src/findhome/jobs/details.py#L191), [`submit_details()`](../../backend/src/findhome/jobs/details.py#L267) |
| Exact routes to your points: the button, the step for homes ≥ the threshold | [`transit()`](../../backend/src/findhome/api/routers/house.py#L200), [`compute_routes()`](../../backend/src/findhome/routes_exact.py#L57) |
| A nearby service excluded, restored or chosen: the viewed home at once, the others in the queue | [`services.py`](../../backend/src/findhome/api/routers/services.py), [`service_places.py`](../../backend/src/findhome/service_places.py) |
| Recompute | [`recompute()`](../../backend/src/findhome/api/routers/scoring.py#L77), [`_recompute_all()`](../../backend/src/findhome/api/routers/scoring.py#L116) |

Callers whose own write must stand (a details read, a scan) go through
[`refresh_quietly()`](../../backend/src/findhome/rescore.py#L195): a failure is logged inside a savepoint, and
Recompute catches up.

**Recompute** is a split button on Candidates
([`fh-recompute-button`](../../frontend/src/app/components/recompute-button.ts)). Its main part recomputes the **new**
listings; its menu, the **active** ones or **all**. Each choice asks `POST /api/scores/recompute {scope, dry: true}`
first and opens a confirmation with the counts: listings scored, house analyses (and their seconds), geocoder calls,
ResRobot calls (always 0). Then `{scope, background: true}` runs [`refresh_rows()`](../../backend/src/findhome/rescore.py#L143)
in the background, committing after each step; `GET /api/scores/recompute/status` reports the phase (geocoding,
analysing, scoring). The scopes ([`scope_rows()`](../../backend/src/findhome/api/routers/scoring.py#L57)):

| Scope | Listings |
|---|---|
| `new` | not rejected (by your status, or by the hard filters under the current config's score), and without a score for the current config, or passing without a house analysis for the current inputs and corrections |
| `active` | not archived, not rejected by your status or by the hard filters (a listing never scored counts) |
| `all` | every listing not archived |

`findhome scores recompute` and `POST /api/scores/recompute {}` stay synchronous and only score.

## Where the code lives

| Concern | File |
|---|---|
| Load, validate, hash | [`config/loader.py`](../../backend/src/findhome/config/loader.py) |
| Write config | [`config/writer.py`](../../backend/src/findhome/config/writer.py) |
| Windows and grids | [`config/timegrid.py`](../../backend/src/findhome/config/timegrid.py) |
| Commute matrix | [`domain/commute.py`](../../backend/src/findhome/domain/commute.py) |
| Scoring | [`domain/scoring.py`](../../backend/src/findhome/domain/scoring.py) |
| Zones, search area, area function | [`geo/`](../../backend/src/findhome/geo/area.py), [`api/routers/geo.py`](../../backend/src/findhome/api/routers/geo.py) |
| Walking network, timetable, buildings | [`geo/build_network.py`](../../backend/src/findhome/geo/build_network.py), [`geo/build_timetable.py`](../../backend/src/findhome/geo/build_timetable.py), [`geo/build_buildings.py`](../../backend/src/findhome/geo/build_buildings.py) |
| Zone analysis (heatmaps) | [`zone/`](../../backend/src/findhome/zone/heatmap.py), [`config/zone.yaml`](../../config/zone.yaml) |
| Area editor (UI) | [`pages/map/area-mode.ts`](../../frontend/src/app/pages/map/area-mode.ts) |
| Locations editor (UI) | [`pages/locations.ts`](../../frontend/src/app/pages/locations.ts) |
| Tests | [`tests/config/test_config.py`](../../backend/tests/config/test_config.py), [`tests/unit/test_commute_plan.py`](../../backend/tests/unit/test_commute_plan.py), [`tests/unit/test_scoring.py`](../../backend/tests/unit/test_scoring.py), [`tests/unit/test_area.py`](../../backend/tests/unit/test_area.py) |
