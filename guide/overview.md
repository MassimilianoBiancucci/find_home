# Guide

This guide describes find_home as it is today: what it does, how it is built, the principles every change
follows and the known limits. It wins over older notes in the repo (`tasks/`, READMEs). Keep it true in
the same commit as the code it describes; the [guide skill](../.agents/skills/guide/SKILL.md) says how.

Read [architecture/introduction.md](architecture/introduction.md) before any code change. Read
[architecture/config_and_locations.md](architecture/config_and_locations.md) before changing a config file's
shape, the commute matrix or scoring. Read [architecture/agent_contract.md](architecture/agent_contract.md) before
changing the CLI, the ingest/digest endpoints, the run records, the agent launcher or the `find-home` skill. Read
[architecture/pets.md](architecture/pets.md) before changing how pet statuses are written,
[architecture/chat.md](architecture/chat.md) before changing the Chat page, `contact.yaml` or the `contact/` prompts
and their schemas, and
[architecture/jobs.md](architecture/jobs.md) before adding or changing a job, and
[architecture/pipeline.md](architecture/pipeline.md) before changing an update step or a site's `pipeline:`. Read
[principles/personal_data.md](principles/personal_data.md) before adding or renaming a config or env file, and
before writing test data, docs or notes: personal data is never committed. Read
[principles/experience.md](principles/experience.md) before changing the UI or an endpoint it calls: one user, one machine, so the
experience comes before saving requests or computation.
Read [documentation/api_keys.md](documentation/api_keys.md) to set up or debug provider keys, and
[documentation/providers.md](documentation/providers.md) for what each provider does.

## What the application is

find_home is a personal skill app for finding a rental home in Stockholm for one person and two cats: an agent
skill extended with a local web UI. Buying is planned; the data model already carries `listing_kind` rent | buy.
The UI brand is **find_home**, with **Skill App** underneath. Other cities require adapted site integrations,
geodata and routing coverage; other countries also require changes to Swedish pricing and housing conventions.

It has three layers. The **app** (FastAPI, Postgres, Angular) stores listings from many sites, dedupes them across
sites, computes commute times to the user's points and scores every listing against the user's configuration. It
contains no LLM code. The **configuration** is plain YAML and Markdown (`config/`, `sites/`), validated by JSON
Schemas and edited by the user, the UI and the agent. The **skill** (`.agents/skills/find-home/`) drives an external
agent (Claude Code or Codex) to scan what scripts cannot, evaluate listings and onboard sites; the agent writes back
only through the `findhome` CLI.

External systems: listing websites (scanned by scripts or by the agent's browser), routing and geocoding providers
(haversine estimate, OSM Nominatim/OSRM, Trafiklab ResRobot, Google Routes), OSM Overpass for nearby services and
an OSM-based vector map style.

## Directory map

| Path | Content |
|---|---|
| [`backend/src/findhome/api/`](../backend/src/findhome/api/main.py) | FastAPI app and routers (`/health`, `/api/...`) |
| [`backend/src/findhome/config/`](../backend/src/findhome/config/loader.py) | YAML loading, schema validation, cross-file checks, config hash, comment-preserving writer, hot reload |
| [`backend/src/findhome/domain/`](../backend/src/findhome/domain/models.py) | API contract models, normalisation and dedupe keys, suspected duplicates, the feedback guess, the building's age class, commute matrix, scoring |
| [`backend/src/findhome/providers/`](../backend/src/findhome/providers/registry.py) | routing, geocoding and POI adapters and their registry |
| [`backend/src/findhome/geo/`](../backend/src/findhome/geo/area.py) | zones, the search area function, geodata builders (`data/geo/`, gitignored) |
| [`backend/src/findhome/zone/`](../backend/src/findhome/zone/network.py) | zone analysis: walking / cycling network, target sets, heatmap engine (`zone.yaml`) |
| [`backend/src/findhome/scanning/`](../backend/src/findhome/scanning/runner.py) | scripted site scans and the onboarding probe |
| [`backend/src/findhome/pets/`](../backend/src/findhome/pets/apply.py) | pet wording rules and who decides a listing's pet status |
| [`backend/src/findhome/jobs/`](../backend/src/findhome/jobs/service.py) | jobs: analyses over a subset of listings (pet checks, details, ad status) |
| [`backend/src/findhome/pipeline/`](../backend/src/findhome/pipeline/supervisor.py) | the update pipeline per site: settings, supervisor, steps |
| [`backend/src/findhome/digest/`](../backend/src/findhome/digest/history.py) | history and listing digests for agents |
| [`backend/src/findhome/agentrun/`](../backend/src/findhome/agentrun/launcher.py) | run folders and the external agent launcher (headless CLI or a VS Code link; the Chat page's turns) |
| [`backend/src/findhome/chat/`](../backend/src/findhome/chat/service.py) | the Chat page: context pack, your details, prompt render, turns |
| [`backend/src/findhome/db/`](../backend/src/findhome/db/repo.py) | SQL access and the migration runner |
| [`backend/src/findhome/cli/`](../backend/src/findhome/cli/main.py) | the `findhome` CLI |
| [`backend/migrations/`](../backend/migrations/001_init.sql) | plain SQL migrations |
| [`backend/tests/`](../backend/tests/conftest.py) | unit, config and Postgres-backed API tests |
| [`frontend/src/app/`](../frontend/src/app/app.routes.ts) | Angular pages (the Chat in `pages/chat/`), services and the YAML editor |
| [`config/`](../config/README.md) | YAML configuration and [`schemas/`](../config/schemas/locations.schema.json); personal files (`locations`, `profile`, `search_area`, `contact` and the `*.env` files, `site_logins.env` among them) are gitignored, each with a committed `*.example.*` |
| [`sites/`](../sites/README.md) | one folder per listing website: `site.yaml` (with its update `pipeline:`), `NAVIGATION.md`, probes, field reports (`reports/`), the browser scripts (`extract.js`, `detail_extract.js`, `status_check.js`) |
| [`.agents/skills/`](../.agents/skills/find-home/SKILL.md) | skills (`find-home`, `guide`, `advanced-planner`); linked into `.claude/skills/`; `find-home/prompts/contact/` holds the Chat page's templates |
| [`scripts/`](../scripts/install.sh) | install, infrastructure restart, smoke check, free ports, skill sync, `findhome` wrapper |
| [`.vscode/`](../.vscode/launch.json) | debug configurations and tasks (`FH:` prefix) |
| [`docker-compose.yml`](../docker-compose.yml) | Postgres :5434 (local storage in gitignored `data/postgres/`) and pgAdmin :5052 |
| [`guide/documentation/`](documentation/api_keys.md) | how-to and reference pages for the user: provider keys, what each provider does, Google costs, ports, agent permissions |
| `data/` | runtime data, gitignored: `postgres/`, raw scan pages (`raw/`), floor plan previews (`floorplans/`), geodata |
| [`tasks/`](../tasks/README.md) | planning history and backlog (not current state) |
| [`runs/`](../runs/README.md) | agent run folders (gitignored); `runs/state/<site>.json` (scan URLs, page size) and the jobs' CLI fallback files |
| `inbox/` | browser scan results (gitignored): files to import, `processed/` (also the record of each posted page), `failed/`, `cancelled/<run>/` (late files of a cancelled run) |

## Guide index

- [architecture/introduction.md](architecture/introduction.md): components and the main flows.
- [architecture/config_and_locations.md](architecture/config_and_locations.md): config files, points, trips and windows, config hash, commute matrix, zones and the search area, walking network and timetable data, zone analysis (heatmaps), scoring.
- [architecture/agent_contract.md](architecture/agent_contract.md): how the agent reads and writes through the CLI and API; run records and the agent launchers.
- [architecture/pets.md](architecture/pets.md): pet statuses, who decides them (user > agent > site > keywords), the wording rules.
- [architecture/jobs.md](architecture/jobs.md): jobs over a subset of listings, the pet checks, exact routes, undo.
- [architecture/chat.md](architecture/chat.md): the Chat page: contact messages to landlords, `contact.yaml`, the context pack, prompts, one Claude session per conversation, the API and the page.
- [architecture/pipeline.md](architecture/pipeline.md): the update pipeline per site (scan → details → pets → status → analysis → routes → score), its supervisor and records.
- [principles/personal_data.md](principles/personal_data.md): personal files are gitignored, dummy examples are committed, tests and docs use fictional data.
- [principles/experience.md](principles/experience.md): one user on one machine: the interface reacts to every input, and uses the backend and the data freely.
- [documentation/api_keys.md](documentation/api_keys.md): how to get and configure the Trafiklab (ResRobot, GTFS), OpenRouteService, Google Maps Platform and Nominatim credentials.
- [documentation/providers.md](documentation/providers.md): what each provider does, limits and cache behaviour.
- [documentation/google-apis.md](documentation/google-apis.md): Google prices, free caps and the cheapest field mask.
- [documentation/ports.md](documentation/ports.md): find_home ports next to the other local stacks.
- [documentation/agent-permissions.md](documentation/agent-permissions.md): permission settings for the external agent.
- [issues/issues.md](issues/issues.md): known limits.
