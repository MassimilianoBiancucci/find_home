# Backlog

Follow-up tasks after `init-project`. Order is a suggestion; each becomes `tasks/<slug>/` when started.

| Slug | What | Notes |
|---|---|---|
| `fill-profile-values` | Fill `config/profile.yaml` TODO(user) values: max rent, min m², move-in window, areas; decide whether 1 rok + sovalkov counts | Pending user input |
| `verify-sites` | Qasa done (active, custom scanner; first dry run on the Mac pending). Remaining stubs: Samtrygg, Bostadsförmedlingen. Blocket Bostad listings already appear on Qasa (`platform: blocket`): check what a separate scan would add | Open per site: native pets filter? login needed? |
| `routing-providers` | Live-test ResRobot (free status, arrive-by, coordinates) and OSM adapters with real keys; optional Google key | See `guide/documentation/providers.md` |
| `reliability-collector` | Collect SL realtime delays (Trafiklab GTFS-RT) per line and hour to turn timetable times into real reliability | Needs `routing-providers` |
| `scoring-v1` | Tune the weighted score with real listings and feedback; reliability penalty calibration | After a few weeks of data |
| `poi-layer` | ~~Overpass POI fetch, map layers, walking time to nearest per category~~ done in `enanche-map`; ~~`neighbourhood` score group~~ done in `improve-house-view`. Left: POIs per listing in the digest | |
| `map-3d` | 3D building extrusion styling, tilt presets, isochrones (commute heat layers per zone done in `enanche-map`: Connectivity mode) | |
| `buy-mode` | Enable `listing_kind: buy`: profile, scoring, Hemnet/Booli site stubs, buy UI fields | Schema already buy-ready |
| `notifications` | How the scheduled agent reports new top matches (run summary, email, push) | |
| `guide-skill-merge` | The guide skill exists in two diverged copies in telia_env (`SKILLs/guide` newer SKILL.md, `.github/skills/guide` has bootstrap.md + check_links.py). find_home carries the merged copy | Housekeeping outside this repo |
| `price-trends` | Rent trends per zone over time from posting dates (`attributes.publishedAt`, Explore filters); revisit a per-scan price table once months of data exist | From `improve-house-view` (no history table for now) |
| `scheduled-status` | Run `listing_status` on a schedule (and the scans) once the job has proved itself by hand | From `improve-site-extraction` #11; the risk notes allow only hand-started browser scans: ask first |
| `qasa-multi-unit` | Map a multi-unit Qasa ad (`homeTemplates`) when one appears: none in 177 seen | From `improve-site-extraction` #4 |
| `qasa-rented-out` | Confirm Qasa's `rented_out` status (and the "uthyrd" overlay) on a live ad; `status_check.js` maps it untested | From gate E |
| `field-schema` | A cross-site schema extension from the field reports' Proposals (video, included costs, wheelchair access, flat number) | From `improve-site-extraction` #10 |
| `gap-audit-closed` | Let `gap_audit.py` skip closed listings (74 Bostadsförmedlingen "not read" gaps are closed ads) | From gate D |
| `service-photos` | Google photos on a nearby service's card (Places API): needs a key with billing, on demand only, a monthly cap under the free 1,000, author and Google attribution shown | From `exclude-services`; terms in its `notes/01_current_state.md` |
| `exclude-chain` | Exclude a whole chain of nearby services (every 7-Eleven) by brand, not place by place | From `exclude-services` |
