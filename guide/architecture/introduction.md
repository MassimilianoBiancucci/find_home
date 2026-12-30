# Architecture: introduction

A short tour of the components and how data moves between them. See the [overview](../overview.md) for the
directory map.

## Components

**Infrastructure.** [`docker-compose.yml`](../../docker-compose.yml) runs Postgres 16 on host port 5434 and pgAdmin
on 5052 with the server preloaded from [`infra/pgadmin/`](../../infra/pgadmin/servers.json). The API and the
Angular dev server run on the host, started by [`.vscode/launch.json`](../../.vscode/launch.json) and
[`.vscode/tasks.json`](../../.vscode/tasks.json). There is one app debug configuration, `FH: Full Stack`, which
launches FastAPI under debugpy. Its `preLaunchTask`, `FH: Dev Prereqs`, runs in sequence: free app ports,
[`scripts/ensure-env.sh`](../../scripts/ensure-env.sh) to create a missing `backend/.venv`, `frontend/node_modules`
or `config/*.env`, [`scripts/infra-up.sh`](../../scripts/infra-up.sh), migrate, then `FH: ng serve`. Angular runs as
a background task; its readiness matcher releases the pre-launch chain when the local URL is printed.
The infrastructure script stops all project containers before running
`docker compose up -d --wait --wait-timeout 90`, which recreates containers whose configuration changed.
Both services have health checks; pgAdmin must answer `/misc/ping` before launch continues. A startup failure
prints service status and recent logs, then stops the containers.
The launch's `postDebugTask`, `FH: Dev Stop`, frees the app ports and runs `FH: Infra Stop`
(`docker compose stop --timeout 30`). A debug restart uses the same stop/start sequence.

Postgres data is bind-mounted from the local `data/postgres/` folder into `/var/lib/postgresql/data`.
The folder and local backups under `data/backups/` are gitignored. Removing containers or Compose volumes
does not delete these database files. A fresh folder is initialised by the Postgres image; an existing cluster
is reused. Keep this folder when cleaning local runtime data.
[`scripts/smoke-check.sh`](../../scripts/smoke-check.sh) checks both Postgres and pgAdmin health.

**API.** [`api/main.py`](../../backend/src/findhome/api/main.py) builds the FastAPI app, binds to 127.0.0.1:8200,
opens an async psycopg pool ([`core/db.py`](../../backend/src/findhome/core/db.py)) without waiting for the
database, loads the config bundle and starts two watchers: one reloads the config, one imports JSON files dropped
into `inbox/` ([agent_contract.md](agent_contract.md)). The API starts even when Postgres is
down: it logs the database URL (password hidden) and whether it is reachable, `/health` reports `db_error`, and
any request needing the database returns 503 with the cause while the pool keeps retrying. Routers live in [`api/routers/`](../../backend/src/findhome/api/routers/listings.py).
Each request gets one connection, committed when the request succeeds.

**Data model.** [`migrations/001_init.sql`](../../backend/migrations/001_init.sql) defines `listings` (one row per
real flat, rent and buy columns), `listing_sources` (one row per site item, with its own content hash),
`listing_status_events`, `feedback`, `evaluations`, `scores` and `commute_results` (both keyed by `config_hash`),
the provider caches (`routing_cache`, `geocode_cache`, `poi_cache`) and `sites`, `scan_runs`, `agent_runs`.
[`002_probes.sql`](../../backend/migrations/002_probes.sql) adds `probes` (the saved test points of a removed map
feature; unused);
[`003_zone_commute.sql`](../../backend/migrations/003_zone_commute.sql) adds `zone_commute` (the Connectivity matrix);
[`004_connectivity_status.sql`](../../backend/migrations/004_connectivity_status.sql) adds its route status and
`provider_failure` (zone points a provider cannot route).
[`005_zone_cache.sql`](../../backend/migrations/005_zone_cache.sql) adds `zone_heatmap` (zone analysis cache).
[`006_zone_index.sql`](../../backend/migrations/006_zone_index.sql) adds `zone_index` (zone indices).
[`007_centroid_commute.sql`](../../backend/migrations/007_centroid_commute.sql) adds `centroid_commute` (station commutes) and
`zone_pattern` (where each zone's best trips start).
[`009_listing_location.sql`](../../backend/migrations/009_listing_location.sql) adds `listing_location` (house analysis cache).
[`010_run_records.sql`](../../backend/migrations/010_run_records.sql) extends `scan_runs` and `agent_runs` into run
records for every scan and agent session; [`011_listing_origin.sql`](../../backend/migrations/011_listing_origin.sql)
adds `listings.origin_site`; [`012_pets.sql`](../../backend/migrations/012_pets.sql) adds the `conflict` pet status,
`pet_source` and `pet_checked_at`; [`013_jobs.sql`](../../backend/migrations/013_jobs.sql) adds `jobs`, `job_runs`
and `job_items`; [`014_agent_outcome.sql`](../../backend/migrations/014_agent_outcome.sql) the agent's own verdict;
[`015_agent_run_process.sql`](../../backend/migrations/015_agent_run_process.sql) the run's process (pid, session
name), its liveness and the late files parked after Cancel;
[`016_agent_usage.sql`](../../backend/migrations/016_agent_usage.sql) the token usage of runs and job items;
[`017_listing_details_job.sql`](../../backend/migrations/017_listing_details_job.sql) the details jobs and their item
outcomes; [`018_ad_status.sql`](../../backend/migrations/018_ad_status.sql) the ad status per source
(`listing_sources.ad_status`, `source_status_events`) and the status jobs ([jobs.md](jobs.md#ad-status));
[`019_status_due.sql`](../../backend/migrations/019_status_due.sql) the status job's default subset;
[`020_ui_settings.sql`](../../backend/migrations/020_ui_settings.sql) UI preferences kept in the database (the
Candidates columns and views); [`021_job_sites.sql`](../../backend/migrations/021_job_sites.sql) a job run's sites
(`job_runs.sites`, one running execution per job and site, [jobs.md](jobs.md#tables));
[`022_routes_exact_job.sql`](../../backend/migrations/022_routes_exact_job.sql) the exact routes job;
[`023_pet_text_job.sql`](../../backend/migrations/023_pet_text_job.sql) the pet check on stored descriptions;
[`024_pipeline_runs.sql`](../../backend/migrations/024_pipeline_runs.sql) the update pipelines (`pipeline_runs`, a
`pipeline_run_id` on scan, agent and job runs; [pipeline.md](pipeline.md));
[`025_update_all.sql`](../../backend/migrations/025_update_all.sql) the update id of an Update all;
[`026_chat.sql`](../../backend/migrations/026_chat.sql) the Chat page's conversations, turns, alerts, message versions
([chat.md](chat.md#storage));
[`027_drop_prompt_overrides.sql`](../../backend/migrations/027_drop_prompt_overrides.sql) drops its per-listing overrides;
[`030_service_places.sql`](../../backend/migrations/030_service_places.sql) your corrections of the nearby services
(`service_exclusions`, `service_choices`).
[`db/migrate.py`](../../backend/src/findhome/db/migrate.py) applies the SQL files in order and refuses edited ones.

**Config.** YAML under [`config/`](../../config/README.md) and [`sites/`](../../sites/README.md), described in
[config_and_locations.md](config_and_locations.md).

**Ingest and dedupe.** [`db/repo.py`](../../backend/src/findhome/db/repo.py) `ingest` matches an item first by
(site, external id), then across sites by the dedupe key from
[`domain/normalize.py`](../../backend/src/findhome/domain/normalize.py) (normalised street and number, floor,
rounded size, 500 SEK price band; [`_find_duplicate()`](../../backend/src/findhome/db/repo.py#L123) then checks the
address with a fuzzy ratio among the listings of that key only). A listing whose ad hides the house number (Qasa and
the Blocket ads it carries) gets another key than the same flat on Samtrygg or HomeQ, so it becomes a second listing.
Those are never merged, only **suspected**: [`domain/duplicates.py`](../../backend/src/findhome/domain/duplicates.py)
[`compare()`](../../backend/src/findhome/domain/duplicates.py#L88) flags another listing when one ad's text links to
the other (its id in a URL, [`link_tokens()`](../../backend/src/findhome/domain/duplicates.py#L38)) or when, on
different sites, the street (and the number when both give one), size (±1 m²), rent (±3 %), rooms and floor (when
both are known) match within 300 m; [`suspected_duplicates()`](../../backend/src/findhome/db/repo.py#L289) runs it
for the listing page. Change detection uses the source's own content
hash, so two sites listing the same flat do not overwrite each other on every scan. Each listing records its
`origin_site`, the site it was first published on: an aggregator's `platforms` map turns `attributes.platform`
into a site slug (Qasa carries HomeQ and Blocket Bostad homes), otherwise the site it was found on. An update
merges `attributes` key by key, so a list-only scan keeps what a listing-page read stored; the keys with a fixed
shape are checked at ingest ([agent_contract.md](agent_contract.md#writing-only-through-the-api)). The pet status
is decided at ingest by source precedence ([pets.md](pets.md)). Ingest with a scan run id links each source to it
([agent_contract.md](agent_contract.md#runs)).

**Sites.** Each `sites/<slug>/site.yaml` says what may scan the site and why not:
`scan.script` (a scripted scanner) and `scan.browser` (the browser agent in your Chrome), each with `enabled` and
a `reason` the UI shows; `role: origin` marks a site that is never scanned and only names where listings found on
an aggregator were first published (Blocket Bostad, HomeQ); `risk_note` records a decision to scan despite
robots.txt or terms. [`SiteConfig.script_scan()`](../../backend/src/findhome/config/models.py) and `browser_scan()`
answer both questions for the engine, the API and the launcher. Registry rules: [`sites/README.md`](../../sites/README.md).

**Scanning.** [`scanning/runner.py`](../../backend/src/findhome/scanning/runner.py) scans one site: status check,
the site's capability check (a scripted scan refused or disabled stops here, before any run row or request, even
when the site keeps a `scanner.py`), robots.txt, filters resolved through the site's `filter_map`
([`scanning/filters.py`](../../backend/src/findhome/scanning/filters.py)), pages fetched with the site's delay,
items parsed by [`scanning/generic.py`](../../backend/src/findhome/scanning/generic.py) (HTML selectors or a JSON
API with a field map) or by an optional `sites/<slug>/scanner.py` (for example
[`sites/bostadsformedlingen/scanner.py`](../../sites/bostadsformedlingen/scanner.py), one request for the whole
region's feed). `local_filter.search_area_buffer_m` drops items farther than that from the search area. A scanner
may also implement `enrich`, which reads a listing's own page
([`enrich_details()`](../../backend/src/findhome/scanning/runner.py#L93)). With `fetch.details.only_passing`, the
runner calls it for every listing that passes the profile's hard filters on the list's values
([`passes_hard_filters()`](../../backend/src/findhome/scanning/runner.py#L71), commute left out) and is new, has no
page read (`attributes.details_checked_at`) or one older than `refresh_days`; without it, for listings not seen
before. Pages are read with the site's delay, up to `max_per_run`. The list-page view is hashed, so later list-only
scans of the same listing stay `unchanged`, while a page read is always stored. Then the items are ingested into a
scan run, and new and changed listings are brought up to date at once: the passing ones get their house analysis,
then every one its score ([`refresh_listings()`](../../backend/src/findhome/rescore.py)). Raw pages are saved under `data/raw/`. Only `active` sites are scanned; a dry run works on any
scriptable site and stores nothing. Browser-only sites (Qasa: 429 to scripts) are scanned by the browser agent
([agent_contract.md](agent_contract.md#runs)).
[`scanning/probe.py`](../../backend/src/findhome/scanning/probe.py) inspects a new site and recommends a fetch method.

**Commute and scoring.** [`domain/commute.py`](../../backend/src/findhome/domain/commute.py) and
[`domain/scoring.py`](../../backend/src/findhome/domain/scoring.py), described in
[config_and_locations.md](config_and_locations.md).

**Digests.** [`digest/history.py`](../../backend/src/findhome/digest/history.py) and
[`digest/listing.py`](../../backend/src/findhome/digest/listing.py) render compact text for agents and for the UI's
copy button. See [agent_contract.md](agent_contract.md).

**Agent runs.** [`agentrun/launcher.py`](../../backend/src/findhome/agentrun/launcher.py) registers a run, then
starts a profile from `config/agent.yaml` headless (no shell; output to `log.jsonl`, the final result event
stored) or returns a VS Code link that opens a prefilled Claude Code tab. Run folders come from
[`agentrun/rundir.py`](../../backend/src/findhome/agentrun/rundir.py); run records from
[`db/runs_repo.py`](../../backend/src/findhome/db/runs_repo.py). One run per profile and site at a time; a timeout
kills it. See [agent_contract.md](agent_contract.md#runs).

**Jobs.** [`jobs/`](../../backend/src/findhome/jobs/service.py) runs named analyses over a subset of listings
(pet wording rules in the app, pet policy check by the agent), each execution with a reviewable, undoable result
per listing. See [jobs.md](jobs.md).

**Chat.** [`chat/`](../../backend/src/findhome/chat/service.py) and `/api/chat` write contact messages to a landlord,
one listing at a time, on request: a Simple message (no questions), Find what to ask (alerts), a Questions
follow-up and a Full message, tuned in a chat; a setting leaves your pets out. Each turn is an agent
run of kind `chat` (`claude -p`, no tools, the whole context in the prompt) that resumes the conversation's Claude
session. Your details come from the personal `config/contact.yaml`. See [chat.md](chat.md).

**CLI.** [`cli/main.py`](../../backend/src/findhome/cli/main.py) is a Typer app. Most commands call the API through
[`cli/client.py`](../../backend/src/findhome/cli/client.py); `db`, `config validate|hash|show|schema` and
`run new` work locally. [`scripts/findhome`](../../scripts/findhome) runs it from the repo root.

**Frontend.** Angular standalone components with signals in
[`frontend/src/app/`](../../frontend/src/app/app.routes.ts). One file per page (candidates, detail, locations,
sites, runs, jobs, job, settings, the help pages) and a folder each for the map and the Chat. The Chat page
([`pages/chat/`](../../frontend/src/app/pages/chat/chat.ts)) uses the three boxes: the listing, functions and
conversations as bubbles on the left, the turns and the message in the middle, the controls and what a prompt is made
of in the right panel; its store polls a running turn every second and keeps the controls per conversation in the
browser ([chat.md](chat.md#page)). [`services/api.service.ts`](../../frontend/src/app/services/api.service.ts) wraps the API;
[`proxy.conf.json`](../../frontend/proxy.conf.json) sends `/api` and `/health` to :8200 (there is no BFF).
Settings edits whole YAML files in CodeMirror; Locations edits points through JSON-patch operations.

**Listing issues.** A missing value is shown, never silently empty.
[`listing_issues()`](../../backend/src/findhome/domain/issues.py) computes them from the listing row on every request
(never stored, so they are true after any scan, job or edit): `move_in_missing`, `photos_missing`,
`floorplan_missing`, `description_missing`, `address_partial`, `coords_missing` / `coords_approximate`,
`rent_missing` / `size_missing` / `rooms_missing`, `page_translated` (the last page read stopped on a translated
page) and `contract_fixed_term` (the contract ends on a set date, `contract_end`). Each has a class: `not_in_source`
(the ad does not give it: its page was read, `details_checked_at`, or it gives words like "enligt överenskommelse" ("Nu" is no issue: available now) or says it has no floor plan, "Planritning saknas"), `check_extraction`
(its page was never read, or every ad has it) or `attention` (nothing is missing, but it matters: the fixed term,
an orange tag), with a hint and, for some, a short `detail` shown apart from the label as a badge that never breaks (the fixed term's "ends 31 May 2027"). In the ⚠ tooltip each issue is a row with its class tag on the right. List rows carry `issue_codes`, the listing its full `issues`. The ad status, pets and
the other contract terms are not issues: they have their own badges ([jobs.md](jobs.md#ad-status), [pets.md](pets.md)).
The Candidates **Contract** column shows only the type, with an orange dot on a fixed term; hovering it opens
[`fh-contract-cell`](../../frontend/src/app/components/contract-cell.ts)'s tooltip: from → to and the length, and the
terms the ad states (extension yes or no, guaranteed, notice) with its wording.

**Candidates search.** The bar above the list
([`CandidateSearch`](../../frontend/src/app/pages/candidate-search.ts)) cuts the list, the board, the status counts and the
Filters charts on every character, in the browser, from the homes the page already holds
([`searchRows()`](../../frontend/src/app/pages/candidate-search.ts)). Every word must be found in the id, address, area, zone, title or
site; case and accents do not count. Its suggestions, by mouse or ↑ ↓ Enter: recent searches, areas and zones with their number
of homes, the best homes (opens them), a search in the ads' own text, and the homes your filters hide, with the reason. Those
come from `GET /api/listings/search` ([`search_listings()`](../../backend/src/findhome/db/repo.py)), asked as you type over every
listing. The text stays while the app is open (`CandidateFiltersStore.search`).

**Candidates list.** [`candidates.ts`](../../frontend/src/app/pages/candidates.ts) is the triage table (keys,
not shown on the page: **j** / **k** move, **←** / **→** page, **Enter** opens, **s** shortlist, **l** like, **r**
reject, **a** archive, **/** focuses the search; **w** opens the Chat for the cursor row, starting a Simple message when the listing has no conversation), or a board (**Table / Board**, kept in the browser). Workflow statuses are coloured badges
([`fh-status-badge`](../../frontend/src/app/components/status-badge.ts): a hue per status, its meaning on hover), and
the status filter is a dropdown of checkboxes ([`fh-status-filter`](../../frontend/src/app/components/status-filter.ts):
a count per status, **All**, **Active** = every status but the terminal ones, **only** one; kept in the browser,
applied in the page). A right click on a row's status badge opens the status menu at the pointer
([`fh-status-menu`](../../frontend/src/app/components/status-menu.ts#L48): every status as its own badge in its colour,
the current one filled and marked, in a rounded glowing panel; a click sets the status, the same call as the keys;
↑ ↓ move, Esc or a click outside closes it, and the page's keys wait while it is open). The **board** ([`candidate-board.ts`](../../frontend/src/app/pages/candidate-board.ts)) shows
the homes that pass your hard filters as cards in one column per status, in `tags.yaml` order (each card: the first
photo with the id, the glowing score, the origin site and the photo count on it; area, address and zone; four tiles,
rent, size, move-in and access, coloured like the table; badges for pets, contract with the fixed-term dot, floor,
lift, balcony, furnishing, issues); dragging a card to
another column sets its status (the same call as the keys, logged with its time); the terminal statuses are folded to
narrow columns that still take a drop; a column shows 40 cards, then **Show more**; the status filter hides columns.
A column with more than 10 cards is a **deck**, like files in an archive drawer: each card tucked under the next and
leaning back, its top strip showing (photo, id, score); the card under the pointer stands up and is pulled out, its
neighbours half up (`OPEN`), so moving along the column deals the cards out and folds them back; 120 cards before Show
more. Only transforms move: the tucking margins (`tuck()`) come from the heights measured after each render, the card
under the pointer is found from the event (no measuring), and `deal()` writes the transforms in one animation frame,
outside Angular's change detection, only when that card changes.
The server applies the search, the scope chips, **Hide rejected** (a red badge: filled
while rejected homes show, outlined while they are hidden) and **Hide closed** (amber, the same way: homes whose ad
is closed on every site). While rejected homes are hidden, **Show move-in misses** (cyan, the same way) brings back
the homes rejected only by the move-in window (`move_in_to`, `move_in_from_slack`; `GET /api/listings?move_in_misses=true`),
their date in red. The three toggles are kept in the browser. The id is a violet pill (`.fh-id-badge`); hovering or focusing **it** opens the home card, so the
other cells keep their own tooltips. The **Issues** column shows a yellow "⚠ n" badge; hovering it opens the tape tooltip
([`fh-issue-tip`](../../frontend/src/app/components/issue-tip.ts): a yellow panel in an animated yellow-black border,
still under reduced motion) with each issue, its class and hint. The **Feedback** column shows your latest feedback
as a glowing badge (like green, neutral grey, dislike red) or, when you gave none, the guess of it: the same badge
dashed and empty ([`fh-feedback-tip`](../../frontend/src/app/components/feedback-tip.ts#L78)).
Hovering it opens a card: for yours, the good and the wrong tags as chips, your note and its date; for a guess, a
dislike-to-like meter with its p(like), the **auto tags** the home's own facts tick (`tags.yaml` `auto_tags`, each
chip marked with a small glowing A and the line "from the home's facts, not guessed"), the guessed tags with their
share, and the three judged homes most alike with their similarity as bars. The list sends them with each home (`feedback_last`, and `feedback_guess` and
`feedback_auto_tags` for a home without feedback, from the judged homes read once per request:
[`list_listings()`](../../backend/src/findhome/api/routers/listings.py#L33),
[`feedback_examples()`](../../backend/src/findhome/db/repo.py#L326)); the column sorts liked first, a guess by its
p(like) ([`feedbackRank()`](../../frontend/src/app/components/feedback-tip.ts#L9)). A clock at the end of a row says the ad's status
was not confirmed in `agent.yaml` `ad_status.stale_after_days` (sent with the list as `stale_after_days`). Hovering
it opens [`fh-stale-tip`](../../frontend/src/app/components/stale-tip.ts): the days since the last confirmation (or
"Never confirmed" and how long ago the home was found) on a bar with the limit in the middle; the ad on each site
(status pill, when and how it was last checked, first and last seen by a scan: `ad_sources.first_seen` /
`last_seen`); and the history, newest first (found on each site, ad status changes, your status changes), fetched
from the listing on the first hover and kept for the session. The page then applies the ranges of the **Filters**
bubble (ranges and chips) and the sort ([`rows`](../../frontend/src/app/pages/candidates.ts#L231)). Every column header but Id sorts:
the first click puts the better end first (score high, rent low, move-in early), the second reverses, and homes
without the value stay last. The default is score, high first.

The **Columns** bubble ([`fh-candidate-columns`](../../frontend/src/app/pages/candidate-columns.ts), under Filters)
chooses the columns and their order: the default ones, plus building and flat (floor, lift, balcony, built, furnished,
alcove), contract and dates (contract from / to, guaranteed and notice months, short-term, Bostadsförmedlingen's apply
by, the ad's move-in wording, deposit), ad and data (ad status per site, last confirmed, **last check** — when and how the status was last checked on any site,
by a scan or the status job, with each site's rule on hover —, found on, first seen,
changed, photos, plan) and score parts (each preference group, 0–100, and the zone). Every column sorts (`COLUMNS`
gives each one its sort value). The shown columns are autosaved, and named views saved, in the app database
(`ui_settings`, [`020_ui_settings.sql`](../../backend/migrations/020_ui_settings.sql),
`GET|PUT /api/ui-settings/{key}`), so they survive clearing the browser; Reset brings back the default layout.

The Filters bubble ([`fh-candidate-filters`](../../frontend/src/app/pages/candidate-filters.ts#L415), registered in
box 1) has one two-ended slider per value: score, rent, rent per m², move-in date, rooms, size, transport and
services. A slider spans the 2nd to 98th percentile of the homes' values
([`domainOf()`](../../frontend/src/app/pages/candidate-filters.ts#L83)). An end left at the edge is open, so outliers
stay in and the label shows ≤ / +. Homes without the value stay in unless you untick "no value". Move in has a
**your window** shortcut (`hard_filters.move_in_from` → `move_in_to`). On hover a slider unfolds its distribution
([`histogram()`](../../frontend/src/app/pages/candidate-filters.ts#L98)): the bars count the homes that pass every
*other* filter, and their bright part is the share inside this one. A long range gets bars of a whole number of
steps (rent bars of 1 000 kr); a short one, one bar per value (rooms). Hovering a bar shows its values and how many
homes it holds ([`showTip()`](../../frontend/src/app/pages/candidate-filters.ts#L470)).

Above the sliders, chips filter by **Website** (the site a home was first published on or found on), **Pets**,
**Contract** and **Issues** (one chip per issue, and "No issues") ([`CAT_FIELDS`](../../frontend/src/app/pages/candidate-filters.ts#L57)). Chosen chips of one group are
alternatives (any of them); groups and sliders combine. The ⊘ inside a chip's right end leaves out the homes with
that value instead (struck through; a home found on an excluded site is left out); it is off while a chip of the
same group is chosen, since the others are left out already, and choosing one drops the group's exclusions
([`toggleExcl()`](../../frontend/src/app/pages/candidate-filters.ts#L235), [`applyAll()`](../../frontend/src/app/pages/candidate-filters.ts#L69)). A chip is outlined until chosen, then filled with its
colour and glowing, like the Hide rejected badge; its count is the homes it would keep with the other filters. After Hide rejected changes, every chart opens
for a moment ([`flash()`](../../frontend/src/app/pages/candidate-filters.ts#L250)) and animates to the new homes.
[`CandidateFiltersStore`](../../frontend/src/app/pages/candidate-filters.ts#L182) keeps every filter in the browser:
the ranges, the chosen and left-out chips and the sort under one key, read back keeping only well-formed entries
([`readSaved()`](../../frontend/src/app/pages/candidate-filters.ts#L153)), and Hide rejected, Hide closed and Show
move-in misses each under its own ([`toggle()`](../../frontend/src/app/pages/candidate-filters.ts#L195)), so a reload
opens the list as you left it. **✕ Clear** at the top of the Filters box, with the number of filters on, clears the
ranges and the chips ([`clear()`](../../frontend/src/app/pages/candidate-filters.ts#L227)); the sort and the toggles
stay.

```mermaid
flowchart LR
  API[GET /api/listings: status, search, scope, hide rejected] --> ALL[all]
  ALL -->|base| B[Filters bubble: domains, histograms]
  ALL --> F[applyAll: ranges and chips]
  B -->|ranges, chips| F
  F --> SO[sortRows: column, direction] --> R[rows: table pages, j/k, prev/next order]
```

| Step | Code |
|---|---|
| Ranges and chips | [`applyAll()`](../../frontend/src/app/pages/candidate-filters.ts#L69), [`applyFilters()`](../../frontend/src/app/pages/candidate-filters.ts#L48) |
| Sort | [`sortRows()`](../../frontend/src/app/pages/candidate-filters.ts#L122) |
| Hide rejected reload and chart flash | [`toggleRejected()`](../../frontend/src/app/pages/candidates.ts#L284) |

**Sites, Runs and Jobs.** [`sites.ts`](../../frontend/src/app/pages/sites.ts) has **Update all** and a link to
**How an update works** (`/help/update`) in its header, and shows one fixed-size
[`site-card`](../../frontend/src/app/pages/site-card.ts) per site (scannable, to onboard, then a collapsed
origin-only section): status and role chips, one row per scan method with the reason when it is off, counts that
open Candidates filtered by site or origin, the last update (its status, the running step and its time, its steps in
miniature: [`fh-pipeline-strip`](../../frontend/src/app/components/pipeline-strip.ts); else the last scan), and the
actions: **Update** (glowing; Cancel while it runs) and **Show pipeline**, or Onboard for a site to onboard
([pipeline.md](pipeline.md#the-pipeline-page)). Long text and errors stay behind a click
([`fh-popover`](../../frontend/src/app/components/popover.ts)), so cards never grow.
[`runs.ts`](../../frontend/src/app/pages/runs.ts) is the run timeline with filters and a drawer
([`run-drawer.ts`](../../frontend/src/app/pages/run-drawer.ts): handover, counts, cost, permission denials, live log,
listings of a scan run); `?agent=`, `?scan=` and `?job=` open a run directly. Above the timeline, **Updates** lists
the pipeline runs (one line each); **Its runs** filters the page to one update (`?pipeline=`) and lists its steps,
each with a link to the run it started. [`jobs.ts`](../../frontend/src/app/pages/jobs.ts)
lists the jobs; [`job.ts`](../../frontend/src/app/pages/job.ts) shows a job's executions and items (before → after,
evidence, undo) with the settings panel ([`job-settings.ts`](../../frontend/src/app/pages/job-settings.ts): subset,
live match count, N, launcher). Agent launches go through
[`fh-launch-button`](../../frontend/src/app/components/launch-button.ts) (CLI, or VS Code: opens the prefilled tab
and copies the prompt). Pet badges ([`fh-pet-badge`](../../frontend/src/app/components/pet-badge.ts)) show who set
the status (U / A / S / K) and the evidence; the detail page lets you set your own answer.

**Photos.** [`fh-gallery`](../../frontend/src/app/components/gallery.ts) shows a listing's `photo_urls` and
`floorplan_urls` (Photos / Floor plans tabs, thumbnails, a full-screen viewer with arrow keys, Esc, swipe and
a zoom bar at the bottom centre: a slider from 100 to 500 %, − / +, the percentage (back to 100 %), the wheel or a
trackpad pinch, + / − / 0 and double-click for 250 %; while zoomed, dragging moves the image and swiping is off). The floor plan preview on the page has the same zoom bar,
a trackpad pinch or Ctrl + wheel (the plain wheel scrolls the page), double-click and dragging; a click opens the
viewer only at 100 %. It loads the images lazily from the site's own URLs; photos that fail to load are dropped
from the count, while a plan that fails becomes a link card.

**Floor plans.** Sites link plans as images, as PDFs (often without `.pdf` in the URL) or as interactive viewer
pages. [`classify_floorplan()`](../../backend/src/findhome/scanning/floorplans.py) gives each link its kind once,
from one HEAD request's content type (the extension when HEAD is refused), and renders a PDF's first page to
`data/floorplans/<sha1>.png`, served by `GET /api/floorplans/<sha1>.png`. The result is kept in
`attributes.floorplans` (`{url, kind, preview, unit}`), and a link already there is never fetched again. The gallery
shows an image as it is, a PDF by its preview with a "PDF ↗" link to the original (a link card when there is no
preview), and a viewer page as an "Interactive floor plan ↗" card. The detail page shows it at the top, foldable
([`band`](../../frontend/src/app/components/gallery.ts#L177)): folded (the default), one band of thumbnails; a
thumbnail or the ▸ toggle unfolds it to the main image on that photo. There, only ⛶ opens the viewer; the map's
listing panel shows a three-thumbnail strip (`compact`), fetching the listing on selection because map features carry no photos. Listings with exactly 6
photos and no `attributes.photo_count` come from scans that kept only 6, and the gallery says the next browser
scan fills them in.

The shell ([`app.html`](../../frontend/src/app/app.html)) labels the app **find_home**, with **Skill App** under the
name. The sidebar and README share SVG wordmarks: [`brand.svg`](../../frontend/public/brand.svg) uses the dark
theme's silver and violet; [`brand-light.svg`](../../frontend/public/brand-light.svg) uses the light theme's dark
text and purple. The app chooses its current theme; the README's `<picture>` follows the reader's colour scheme.
Both keep the house mark from [`favicon.svg`](../../frontend/public/favicon.svg), used for the browser tab.
Public UI screenshots live in [`docs/screenshots/`](../../docs/screenshots/README.md);
they show public listing and site data, with personal map points, commute overlays and search areas hidden.

The shell has three boxes, like the Telia debug UI: box 1 holds
the navigation bubble (pages, with the map modes as child entries) and the bubbles of the active page; box 2 is
the routed page; box 3 is an optional right panel. A page publishes its bubbles and panel as `TemplateRef`s
through [`LayoutService`](../../frontend/src/app/services/layout.service.ts) `register`, which removes them when
the page is destroyed. Box widths and collapsed bubbles persist in localStorage; drag handles resize the boxes.
In the Pages bubble each page has its own colour and a line icon ([`fh-nav-icon`](../../frontend/src/app/components/nav-icon.ts)),
shown on the right of its row in a round badge: outlined at rest, filled and glowing for the current page; the key
of its shortcut is in the tooltip. The list sits in a bright gradient frame and the map modes in a smaller one under
Map (the `bright-frame` mixin in [`app.scss`](../../frontend/src/app/app.scss)), joined to the Map row by a short
glowing stem only while a map page is open. Collapsed, box 1 is a rail of the
same badges.

**House page.** The detail page ([`detail.ts`](../../frontend/src/app/pages/detail.ts)) shows a ⚠ next to the id
when the listing has issues (the same tape tooltip), the status picker (`rejected` first, the status you set most,
then the lifecycle order of `tags.yaml`) and, in its head, **✉ Write to landlord**, which opens the Chat
with the listing (the badge shows its newest conversation's version and whether it was sent), loads the listing and its
house analysis (`GET /api/listings/{id}/location`) side by side. Its main column, top to bottom: the photo band;
the description card (title, address, the key facts as labelled bubbles coloured like the candidates table, as many per row as fit, each value sized to its tile and its own length so nothing is cut with "…" (`--len` and container units in `.fh-fact-v`), a fixed term's end in orange under the contract type, a **Built** fact with the build year and its age class under it as a small glowing badge in the class colour (pre-war before 1940, post-war 1940–1975, modern, new build in the last 5 years; the Stockholm era of the year, such as funkis or miljonprogrammet, on hover; [`buildingAge()`](../../frontend/src/app/format.ts#L18) from the API's `building_age`, [`building_age()`](../../backend/src/findhome/domain/building.py#L16)), for Bostadsförmedlingen a **Queue** fact (your place out of
the applicants, coloured violet once you registered, green in the first 3, amber within the first tenth, red beyond,
with a badge: registered, can apply, 3 at once or can't apply; [`queue.ts`](../../frontend/src/app/queue.ts)), ✓ / ✕ / ?
chips for lift, balcony and furnished (~ and the site's words for partly furnished) and the age class as a glowing chip, under them a glowing
**⧉ N suspected duplicates** badge when there are any (it scrolls to the card below), the ad's text folded to a one-line peek until **Description** is clicked); **Issues** (one row per issue with its class and hint, and **Complete
details**, which runs the details job on this listing only: the agent one for browser sites, the in-app one for
Bostadsförmedlingen); **Contract and conditions** (contract terms with the ad's wording on hover, requirements,
what the rent includes, amenities; display-only, never scored, hidden when the ad gives none); **On the map**; **This home** and **Its zone** side by side; the **Commute** table (a manual check, outside the score);
the latest agent evaluation (pros, cons and questions for the landlord as lists). The side column holds, first and only when there are any, **Possible duplicates** (each suspect as a link to its
listing with its origin site, why it is suspected, `linked` or `same facts`, and `closed` when none of its ads is
open), then **Where**,
**Score** (folded to its total, with the transport and services groups beside it as coloured pills, until clicked;
each group as a bar coloured by its score), **Pets** (folded to the status and who set it, open by itself when the sources disagree; inside, the evidence and your
answer as chips), **Feedback** (open at first, its header folds it and the fold holds while you step between homes; a folded **Guess** line, then
polarity, the good and the wrong tags as two rows of chips usable with any polarity, each row most likely first
([`orderByChance()`](../../frontend/src/app/pages/feedback-order.ts): the tags the facts tick, then the open tags by their
chance among the similar homes you tagged, the guess's `tag_p`, then the rest in tags.yaml order, and last the tags
the facts rule out, `feedback_decided`; a chip's tooltip gives its chance), then the folded history of
saved feedback, newest first, each with a ✕ that deletes it (`DELETE /api/listings/{id}/feedback/{feedback_id}`). Each
Save adds a snapshot and the buttons keep showing the last saved one; tags ticked from the
listing's facts by `tags.yaml` `auto_tags` are marked with an A; while the home has no feedback the card is prefilled with the
guess and the auto tags, and only Save stores it. The guess,
[`feedback_guess.guess()`](../../backend/src/findhome/domain/feedback_guess.py#L80) through
[`repo.feedback_guess()`](../../backend/src/findhome/db/repo.py#L346), weighs the homes you judged by how alike they
are (score groups, rent, size, rooms, build year, balcony, lift, furnishing, distance): each is labelled by your latest feedback or
else its status ([`label()`](../../backend/src/findhome/domain/feedback_guess.py#L27): rejected = dislike, shortlisted
to applied = like); the tags come from your tagged feedback, never one the home's known facts decide (a furnished home is never guessed unfurnished, see `tags.yaml` below); below 3 judged homes there is no guess), **Routes** (beside the house map), the agent digest (folded, with a copy
chip) and **Sources & timeline** (the status changes as a timeline). Every card uses the `.fh-hcard` look; choices are
bright badges (`.fh-chipf`: outlined until chosen, then filled and glowing) and the main action of a card is a
glowing pill (`.fh-btn-glow`, the others `.fh-btn-ghost`). Navigation buttons (previous and next home with the
neighbour's id in pink, back to the candidates, the pager of the candidates list) are white pills with the arrow in a
glowing round badge (`.fh-btn-nav`). All of these live in [`styles.scss`](../../frontend/src/styles.scss). The cards of
[`house-bubbles.ts`](../../frontend/src/app/house/house-bubbles.ts):
- **This home** (accented): the home's transport, services and combined scores, each with an ⓘ and its
  derivation. Then one row per set (grocery, pharmacy, gym, park, vet, rail, bus): the walk minutes coloured
  green / yellow / red by `zone.yaml` `walk_colours`, the metres, and the count within the choice window;
- **Its zone**: the same rows with the zone's medians, and the zone's indices with their percentile;
- **On the map** ([`house-map.ts`](../../frontend/src/app/house/house-map.ts)): a MapLibre map of its own
  (same style and theme as the main map), centred on the home. A right-click on a service opens the map's
  right-click menu inside it (the same `fh-map-context-menu`, see the map pages) with "Open in Google Maps ↗".
  - The boundary (`GET /api/area/region`: the saved search area of Map → Area, or the analysed zones while none is
    defined, with a world-minus-area mask) is outlined; everything outside it is grey. Every zone keeps a thin outline.
  - Inside the mapped zones: every target within reach (`walks[set].nearby`, nearest first, capped per set) as
    the zone view's 3D pin or object (`TARGET_ICONS`), with the one walked to of each set (the nearest, or your
    choice) larger and glowing. The walking path to it carries its minutes in green / yellow / red. Icons show from zoom 13;
    chips hide a category.
  - A click on a service, or on the walk to it, rings its icon and opens the comparison panel under the map
    ([`ServiceCompare`](../../frontend/src/app/house/service-compare.ts)) with its row marked: one set's places, nearest
    first, with **Use this one**, **Exclude** and Google Maps, the closest SATS and the closest other gym, and the excluded
    places with **Restore**. A click elsewhere on the map, or Escape, closes it; **Compare services** opens it too. Stops
    have none. The calls go through [`ServicePlacesStore`](../../frontend/src/app/house/service-places.store.ts) to
    [`routers/services.py`](../../backend/src/findhome/api/routers/services.py); its `changed` signal makes the house
    page load the walks and the score again, and `HouseTravelStore.dropServices()` forgets the services' routes. What a
    change does: [Excluded and chosen places](config_and_locations.md#excluded-and-chosen-places).
  - Your points are pinned. Computed itineraries are drawn from `HouseTravelStore` along the real lines and
    streets, those of the Routes tab only (`HouseTravelStore.tab`: your points' or the nearby services'; a service
    too near for transit is not drawn, its walk is). Hovering a route, on the map or in a bubble row,
    sets `HouseTravelStore.hover`: [`routeHighlightLayers()`](../../frontend/src/app/pages/map/house-layer.service.ts)
    draw that trip on top with a shade, a glow and a white core, and the other routes dim. **Lines** toggles every
    line of a mode (`GET /api/geo/transit/lines_<mode>`, loaded on first use), under the routes.
    **Home, your points and routes** zooms out to all of them; the 3D house view has the same button.
  - Outside every zone (the analysis answers 409 "outside every zone"): the home's position only.
  - **Full-screen zone view** requests full screen inside the click (browsers refuse it later), then opens
    `/map/zone/<id>?listing=<short id>`;
- **Routes** ([`HouseRoutes`](../../frontend/src/app/house/house-bubbles.ts)), two tabs, each with its own button and
  its own paths on the maps (the tab is `HouseTravelStore.tab`, read through `draw()` by the house map and the zone
  view; computing one kind switches to its tab):
  - **Your points**: per point the free station estimate, or the exact route once computed, with the comparison
    line ("better than N % of zones"), and the exact itinerary with its legs once **Compute routes to your points**
    ran (`POST .../transit?which=points`);
  - **Nearby services**: **Compute routes to nearby services** (`which=services`), then the itinerary to the nearest
    target of each set, with the walk it beats or not.

  Each leg is a badge ([`fh-leg-badge`](../../frontend/src/app/components/leg-badge.ts)): the vehicle's symbol (the
  map's glyphs: metro, train for pendeltåg and lokaltåg, tram, bus, ferry, a walker), the line and the minutes on
  board, in the line's own colour from the saved SL lines, or the mode's default (`domain/probe.py`); a walk is
  dashed; a "N departures" chip says the route has other departures to step through. Hovering a badge gives the
  vehicle, line, direction, the boarding and alighting stops with their times, and what the colour means; a short key
  under the itineraries says the same.

  Each computed route's row folds, closed at first
  ([`HouseRoutes.toggle()`](../../frontend/src/app/house/house-bubbles.ts#L350)): a click on the row unfolds it and
  frames the route on the map, a second click folds it. Unfolded
  ([`RouteDetail`](../../frontend/src/app/house/route-detail.ts#L136)), it lists the route ride by ride on a rail in
  each line's colour (dotted for a walk): every stop with its time, the vehicle, line and direction, the minutes, and
  how the map draws a ride that is not on its own track. Above, the departures ResRobot gave around the slot's time
  (`options`): ‹ › step through them, a time picks one, and the one the slot asks for is marked **scored** (its
  minutes are the ones the scores use). On the last one › turns amber: it asks whether to search for later ones and
  names the cost, one ResRobot call; **Search** adds them to the route
  ([`loadLater()`](../../frontend/src/app/house/house-travel.store.ts)) and picks the first new one. The picked departure is what the house map and the zone view draw
  ([`HouseTravelStore.shown()`](../../frontend/src/app/house/house-travel.store.ts#L106) through
  [`withPicks()`](../../frontend/src/app/house/house-travel.store.ts#L11)). A route cached before the departures were
  kept has only its own: the tab's button then reads **Get the other departures** with its call count (one per such
  route), and asks ResRobot again for them.

  The house map and the list share the hover ([`HouseTravelStore`](../../frontend/src/app/house/house-travel.store.ts)
  `hover`, `hoverLeg`, `focus`, `hoverWalk`, `walkFocus`, `pinned`): hovering a row or a line on the map brings that trip on top and dims the others;
  hovering a badge, a ride of an unfolded row or a leg on the map also edges that leg in white. The map shows no card
  for a route: what it is, is in its row. A click on a row or a line frames the whole trip and unfolds its row; on a
  badge or a ride, that leg.
  The walks to the nearest services behave the same way: hovering one on the map, its legend chip or its row in This
  home draws it on top with a glow and a white dash running from the home to the target, dims the other walks, and
  shows its card ([`walkPopup()`](../../frontend/src/app/house/route-popup.ts): the set's colour, the minutes in the walk's tone, the target, the distance, the choice nearby)
  in the map corner away from the mouse; a click on the walk or its row frames it with the home.
  A click also pins what it framed (`pinned`): the trip, leg or walk stays highlighted (a walk with its card) while
  the mouse moves elsewhere (a hover shows another one meanwhile), until a click on the map away from the lines, a
  click outside the map and the route lists, or Escape.

  Each button carries its call count from the dry run (no API call): the routes not cached plus those cached with
  one departure only ([`HouseTravelStore.callsFor()`](../../frontend/src/app/house/house-travel.store.ts)); a
  Compute asks for both ([`compute()`](../../frontend/src/app/house/house-travel.store.ts#L144), `refresh=true`), and
  with nothing to ask it serves the cache ("cached"). When a tab's dry run counts 0 routes not cached, its routes
  load by themselves as cached, without switching the tab
  ([`HouseTravelStore.plan()`](../../frontend/src/app/house/house-travel.store.ts)). A home scoring at or above the routes threshold whose routes are not computed yet says so above the
  list (`routes.due`).

**Previous and next home.** The bar on top of the detail page steps through the candidates list in the order you
last saw it, with its filters, ranges and sort (also `j` / `k`). A home that is not in that list (opened from the map or by URL)
falls back to the unfiltered list.

```mermaid
flowchart LR
  C[Candidates rows: filtered and sorted] -->|short ids in order| S[CandidateOrderStore + sessionStorage]
  D[Detail page opens id] --> Q{id in the list?}
  Q -->|no| A[GET /api/listings, no filters] --> S
  Q -->|yes| N[prev / next / position]
  S --> N
```

| Step | Code |
|---|---|
| Candidates records its order | [`constructor()` effect](../../frontend/src/app/pages/candidates.ts#L278) |
| The store | [`CandidateOrderStore.set()`](../../frontend/src/app/services/candidate-order.store.ts#L17) |
| Fallback to the unfiltered list | [`ensure()`](../../frontend/src/app/services/candidate-order.store.ts#L23) |
| Neighbours and position | [`around()`](../../frontend/src/app/services/candidate-order.store.ts#L33), [`nav`](../../frontend/src/app/pages/detail.ts#L482) |
| `j` / `k` keys | [`onKey()`](../../frontend/src/app/pages/detail.ts#L589) |

The results live in [`HouseTravelStore`](../../frontend/src/app/house/house-travel.store.ts), per listing, so
the 3D house view reuses them. A service row shows "or N min by transit" when transit beats walking to the same
target. Set colours come from [`set-colours.ts`](../../frontend/src/app/set-colours.ts) (shared with the zone view).

**Explanations.** Every text that explains a value lives in one registry,
[`help.ts`](../../frontend/src/app/help.ts) (`HELP`, keyed by dotted ids: `bubble.<id>`, `panel.<title>`,
`score.<group>`, `zone.<index>`). Each entry has a title, a short text, an optional formula and the config files
and keys behind the value.
- [`fh-info`](../../frontend/src/app/components/info.ts) is the ⓘ button. It opens a popover with the entry, below
  the button or, when there is more room there, [above it](../../frontend/src/app/components/info.ts#L52), scrolling
  within the screen; any scroll of the page closes it. An unknown id renders nothing and warns in development.
- A bubble shows its ⓘ in the header when `bubble.<id>` exists, or when `Bubble.info` names another entry. The
  right panel does the same with `panel.<title>`.
- [`fh-explain`](../../frontend/src/app/components/explain.ts) (inline "How is this calculated?") and
  `fh-explain-dialog` (opened from the popover) add the entry's long text and a `Derivation`: rows of
  input → score 0..1 × weight, with the total.
- Each new computed value in the UI gets an entry, so the user can see how it is derived and which config key to
  change.

The map ([`pages/map/`](../../frontend/src/app/pages/map/map-shell.ts)) is one MapLibre instance owned by
`MapShell` and shared through [`MapStateService`](../../frontend/src/app/pages/map/map-state.service.ts) with
the modes, which are child routes (`/map/explore`, `/map/area`, `/map/connectivity`, `/map/zone`). Modes add named layer
groups (`addGroup`), toggle them (`setVisible`, persisted) and read the shared `selection`. The shell's **Layers
sheet** ([`layers-drawer.ts`](../../frontend/src/app/pages/map/layers-drawer.ts)) shows in every mode: one row of
toggle chips per group (Map: listings, rejected, your points, commute tint; Places; Transit, with the lines and
stations), each in its layer's colour and filled while shown. A glowing **Layers** pill over the map's bottom edge
(counting the layers on) opens it: the sheet, as wide as the map, rounded and a small gap below it, slides up and the
map's bottom edge with it, while the pill fades out; a click on the map, the fold button or Escape slides both back
and the pill fades in. The sheet sits under the map in the page flow and grows from 0 (`grid-template-rows` 0fr → 1fr),
so the map shrinks rather than being covered; `MapShell.resize()` redraws in the same frame (no blank canvas while
the box animates) and, while the sheet moves (`MapStateService.anchorBottomUntil`), keeps the map's bottom edge in
place, so the content slides with the sheet and closing returns to the same view. Open or folded is remembered in
the browser (`fh-map-layers-open`). The base style is
`map.style_url` (light) or `map.style_url_dark` from `config/providers.yaml`; switching the colour mode reloads
the style and re-applies every group. A style that cannot load falls back to a blank background. In dark mode
[`dark-style.ts`](../../frontend/src/app/pages/map/dark-style.ts) recolours the style's water layers after each style
load, because the dark base style paints water barely darker than land.

Every marker is a round **blip** (category colour, white glyph, dark outline, glow) drawn on a canvas by
[`components/map-icons.ts`](../../frontend/src/app/components/map-icons.ts) and added on demand through
MapLibre's `styleimagemissing` (`blip:<glyph>:<rrggbb>`), so blips survive style reloads.
The zone view's heatmap targets are drawn by the same module, as defined in `TARGET_ICONS`
([`zone.service.ts`](../../frontend/src/app/pages/map/zone.service.ts)). Rail, bus and ferry are standing **3D pins**
(`pin3d:<glyph>:<bg>:<fg>`): a shaded badge on a stem with a ground shadow. Parks, groceries, pharmacies, gyms and vets
are standalone **3D objects** (`obj3d:<object>`): a tree, a grocery bag (sticker outline), an extruded green pharmacy cross, an
orange kettlebell (sticker outline), and a black cat with a light halo, so it shows on the dark style. Every target except bus stops and parks
(too many to highlight) also has a coloured glow lying on the ground under it (`halo`). All of them are anchored at the bottom,
stand upright when the map is tilted (`icon-pitch-alignment: viewport`), and are moved above every other layer, so
buildings and the heatmap never cover them. The Heatmap targets bubble has **All targets** and **Rail + bus**
buttons and an **Icon size** slider (0.6× to 1.8×, kept per browser) that scales the icons and their glow.
[`PoiLayersService`](../../frontend/src/app/pages/map/poi-layers.service.ts) adds one layer per POI category, loaded
the first time it is switched on.
**Houses on the map** are a house shape in the score colour (lighter roof, white outline, dark rim, a door, a soft
shadow: [`installHouse()`](../../frontend/src/app/components/map-icons.ts#L242), image `house:<hex>`)
centred on its spot, chosen by [`HOUSE_IMAGE`](../../frontend/src/app/pages/map/map-shell.ts#L87). A home you have
already dealt with (any status but `new`) wears a round badge on its top right corner, a layer of its own
(`listings-badge`, image `badge:<status hex>:<mark>`,
[`installBadge()`](../../frontend/src/app/components/map-icons.ts#L199)): the status colour (`STATUS_TONE` of
[`status-badge.ts`](../../frontend/src/app/components/status-badge.ts)) and its symbol
([`STATUS_MARK`](../../frontend/src/app/pages/map/map-shell.ts#L77)): a tick for shortlisted, a letter for contacted, an
eye for viewing, a filled-in form for applied, a pause for on hold, an arrow up for bidding, and a cross once it is out
of the running (`rejected`, `assigned_elsewhere`). Its size goes by the zoom only (`BADGE_SIZE`: about 22, 27 and 31 px
at zoom 9, 13 and 16), whatever the house's size; [`badgeOffset()`](../../frontend/src/app/pages/map/map-shell.ts#L107)
puts it on the house's corner, and beside a house smaller than itself. The Explore legend shows each status's badge. Homes at
exactly the same coordinates (flats of one building, ads that give only the street) are drawn in a small ring around their
spot, 22 m between neighbours ([`spreadHomes()`](../../frontend/src/app/pages/map/spread-homes.ts)), so from about zoom 15
each shows its own house and badge; zoomed out they overlap, the best score on top. The
house's size goes by the score (0.2× at 0.3, 0.45× at 0.5, 0.95× at 0.7, 1.6× at 0.9, unscored 0.6×; the best drawn on
top); a home still to look at (status `new`, its ad open: `GLOWS` in [`map-shell.ts`](../../frontend/src/app/pages/map/map-shell.ts)) sits inside a soft light of the same colour and scale (`listings-halo`) that reaches all round it and slowly pulses
([`pulseHalo()`](../../frontend/src/app/pages/map/map-shell.ts): a 2.8 s breath, about 12 redraws a second, paused while
the tab is hidden, still under reduced motion); layers that tint zones go below the light; larger as you zoom in; homes your hard filters reject are red dots (the Rejected listings layer), and a home you set
to `rejected` is drawn faded (`icon-opacity` 0.35 on the `listings` layer, in every map mode). In **Explore** the houses are the homes the
**Listing filters** bubble keeps: the Candidates Filters bubble and its store
([`CandidateFiltersStore`](../../frontend/src/app/pages/candidate-filters.ts)), so a filter set on one page holds on the
other, plus Hide closed and **Your rejects hidden** (on by default, kept in the browser:
`CandidateFiltersStore.hideStatusRejected`): the homes you set to `rejected` stay off the map until you turn it off,
then show faded. Hovering a house shows the Candidates hover card
([`fh-listing-card`](../../frontend/src/app/components/listing-card.ts): a header with the id, the title on one line, the
issue count and the score; four figure tiles, rent, size, move-in and Access (transport and services as two equal rows, the
numbers right-aligned with a fixed slot for the estimate LED), coloured like the table; one row of badges, pets, floor, lift, balcony, furnishing ([`furnishing()`](../../frontend/src/app/format.ts#L5)), the building's age class in its colour and your queue place on Bostadsförmedlingen in the queue colour ([`queue.ts`](../../frontend/src/app/queue.ts)); then a two-column table whose values never wrap, the full text
on hover: pets quote, ad status and when it was checked, contract, origin, seen, and best-for or the rejection reasons
as chips) next to the pointer; clicking it pins the card
in the Inspector with the photos, the score and Open listing. Leaving Explore puts every home back on the map.
[`TransitLayersService`](../../frontend/src/app/pages/map/transit-layers.service.ts) draws one line layer per transit
mode (data loaded when first shown; buses from zoom 12) and the stations as blips; the inspector shows a line's
stations in order or the lines serving a station.
[`ConnectivityService`](../../frontend/src/app/pages/map/connectivity.service.ts) holds the zone × point matrix:
the Connectivity mode ([`connectivity-mode.ts`](../../frontend/src/app/pages/map/connectivity-mode.ts)) fills the zones
by minutes for one point or the weighted mix (grey: only failed routes, or only estimates while "exclude estimates"
is on), or by the transport index percentile (average or one time window). Its Matrix bubble shows the route counts per status and the refresh actions with their cost in calls
(Refresh, Retry failed, Update stale); [`connectivity-dialogs.ts`](../../frontend/src/app/pages/map/connectivity-dialogs.ts)
holds the pause decision dialog and the route list (filter by status, point, zone; a row flies to the zone). Explore
can show a light tint of
the same colours; hovering a zone shows its minutes over the map.

**Explore heatmaps.** Explore's **Colour zones by** bubble
([`explore-heat.ts`](../../frontend/src/app/pages/map/explore-heat.ts)) colours every zone by one value:
- the zone indices (transport, services, combined);
- the amount of a service set (per 1,000 homes, per km² or the count, from `zone_index` density);
- commute minutes to one of your points or the weighted mix (the Connectivity matrix);
- listing statistics (count, per km², median rent per m², rent, size, rooms) from `GET /api/zone/stats`.

The **Listing filters** bubble chooses which listings count. The chosen view (`?view=`) and the filters
(`f_<key>`) are kept in the URL. [`ZoneFillService`](../../frontend/src/app/pages/map/zone-fill.service.ts) draws
the choropleth. Its **Heatmap settings** (remembered per browser) are:
- opacity;
- colour ramp (colour-blind-safe sequential ramps, or diverging), with an option to reverse it;
- classes (quantile, equal intervals, percentile rank) and the number of steps;
- display: flat fill, 3D height by value, or a point-density heatmap for listings;
- zone outlines.

Zones without a value, or with fewer than the minimum listings, are drawn as no data. Hovering a zone shows its
value and rank.

**Score tooltip.** [`fh-score-tip`](../../frontend/src/app/components/score-tip.ts) shows a listing's total. On
hover it lists every score group (score, weight, contribution, reason) and the hard filters that rejected the
listing; a click opens the explanation dialog. It is used in the candidates table, the map's listing panel and
the detail page.

**Where the home is.** [`fh-zone-minimap`](../../frontend/src/app/components/zone-minimap.ts) is a small
locator, not interactive unless `interactive`: half of the boundary in view (its fitted zoom plus `AREA_ZOOM_IN`, then panned only
as far as needed to keep the pin inside), the home's zone filled orange, the area outside the boundary grey
(the `GET /api/area/region` mask: the saved search area, or the analysed zones while none is defined), a standing pin
on the home, your points (`GET /api/map/points`) in their category icon and colour, and the zone's name; outside the
boundary, the pin in the grey. Zones, boundary, points and map style are fetched once per session
([`ZoneGeoStore`](../../frontend/src/app/services/zone-geo.store.ts)); saving the area in Map → Area fetches the
boundary again ([`reloadRegion()`](../../frontend/src/app/services/zone-geo.store.ts#L15)), so every open map redraws it. The listing page has it as the **Where**
card at the top of its side column, interactive: drag, wheel and +/− zoom, and ⟲ back to the first view
([`frame()`](../../frontend/src/app/components/zone-minimap.ts#L163)). The candidates table reuses one instance in its hover card (after
250 ms on a row), with the photo, rent and rent per m², rooms and size, building, pets, contract, status and the
two score groups that add most. Each listing carries `zone_id` / `zone_name` (`GET /api/listings`, by point in
polygon on the zones) and `house_transport` / `house_services`, the home's own 0-100 scores from its cached house
analysis (`listing_location`; empty until the listing is opened or `findhome listings location --all` runs, and
outside the zones). Transport includes the reach to your points (`payload.scores`); `house_estimated` says some of
its minutes are Connectivity estimates. The table shows them as the Transport and Services columns.

**Estimates.** An orange dot (`.fh-est-dot`) sits next to a value that uses estimated minutes: the main score
(`fh-score-tip`, when a breakdown group has `estimated`), the Transport column, and the This home tiles (with an
"estimate" badge). The ⓘ dialog lists the per-point minutes and their source, and help entries carry an
`engineer` list (data sources and their order, tables, cache keys, where values are stored) shown under "For the
developer".

**Value colours.** Rooms, m², rent and rent per m² are coloured in the candidates table, its hover card and the
listing page. `GET /api/listings/scale`
([`value_scale()`](../../backend/src/findhome/domain/value_scale.py#L56)) returns the sorted values of the listings
still in the running (scored, not rejected by a hard filter, not rejected or archived by you) and your targets:
`hard_filters.max_rent_sek` / `min_size_m2` / `min_rooms_rok` as limits, `cost.ideal_rent_sek` (else 0.75 × the
max, as the cost group) and `space.ideal_size_m2` as ideals.
[`rateValue()`](../../frontend/src/app/value-scale.ts) averages the percentile (better than N %) with the place
between limit and ideal; past the limit is red. Green from 0.67, amber from 0.33. The tooltip of a value says why.
The move-in date (the candidates table's **Move in** column, its hover card and the listing page) is coloured
against your window, `hard_filters.move_in_from` → `move_in_to`, which the same response carries as `move_in`:
[`rateMoveIn()`](../../frontend/src/app/value-scale.ts#L63) gives green inside, amber before (not rejected),
red after (rejected by `move_in_to`), and no colour when no window is set. A home available now (`move_in_now`, computed
per request by [`is_now()`](../../backend/src/findhome/domain/move_in.py#L27)) shows **Now** and is coloured, sorted and
filtered as today ([`moveInDate()`](../../frontend/src/app/value-scale.ts#L55)).

**Zone mode** (`/map/zone`, `/map/zone/:id`, [`zone-mode.ts`](../../frontend/src/app/pages/map/zone-mode.ts#L116)) studies one zone.
Without an id it is a picker: every zone is outlined, hover highlights one, a click opens it.
[`ZoneService`](../../frontend/src/app/pages/map/zone.service.ts#L47) owns the state and the layer groups:

```mermaid
stateDiagram-v2
  [*] --> picking: /map/zone
  [*] --> focusing: /map/zone/:id, right-click "Open zone view", Connectivity panel link
  picking --> focusing: click a zone
  focusing --> focused: fly-to 1.5 s, pitch 55°
  focused --> focused: targets, walk / bike, neighbours → heatmap reload
  focused --> picking: Pick another zone
  focused --> [*]: leave the mode (camera restored)
```

| Step | Code |
|---|---|
| picker: outline, hover, click | [`installPicker()`](../../frontend/src/app/pages/map/zone.service.ts#L78) |
| load facts and lines, then heatmap and targets | [`select()`](../../frontend/src/app/pages/map/zone.service.ts#L113) |
| neon outline (three blurred lines), dimmed outside, 3D buildings at distance 0 from the zone | [`drawFocus()`](../../frontend/src/app/pages/map/zone.service.ts#L200) |
| streets coloured by minutes (`zone.yaml` `bins_min`), grey beyond the cutoff, under the 3D buildings (a building in front hides the streets behind it, which show faintly through its 0.72 opacity, so the depth reads) | [`drawHeat()`](../../frontend/src/app/pages/map/zone.service.ts#L239) |
| camera saved on the first focus, `flyTo` with tilt and bearing | [`flyTo()`](../../frontend/src/app/pages/map/zone.service.ts#L328) |

The right panel shows, in order:
- the three zone indices (transport, services, combined: value, percentile, an ⓘ with the derivation), a one-line
  insight, and two collapsed sections: transport components and services per set (walk, count within reach,
  score), each with "How is this calculated?";
- "Where the best trips start": the zone's connectivity centroids and, per route, the rail vs bus share of the ride
  near the zone. The Zone bubble's **Show centroids** switch (off by default, remembered like other layers) draws
  each centroid with its `centroids.range_m` circle, a polygon in metres so it keeps its size when tilted;
- KPI tiles (median walk per target set, share of homes within 5 and 10 minutes, lines at the zone's stops);
- collapsed sections: metro lines, bus lines, other transit (stops served and the peak departures per hour at the
  zone's stops), services in the zone, and nearby zones' extra lines.

**House in 3D.** `/map/zone/<zone id>?listing=<short id>` (from the house page's map bubble)
loads the house analysis and focuses the zone on the house: the camera flies to the address, tilted
([`ZoneService.select()`](../../frontend/src/app/pages/map/zone.service.ts) with a focus point). Then
[`HouseLayerService`](../../frontend/src/app/pages/map/house-layer.service.ts) adds the `house` layers:
- the building under the address, found with `queryRenderedFeatures` on the 3D building layer once tiles are
  idle and extruded in the accent colour (a 12 m box when no footprint is found); the home itself as the same house
  marker as every listing, larger and bright violet (`houseId('#c44dff')`), inside a wide violet light with a brighter
  core. Meanwhile its own listing marker is left out (`MapStateService.focusListing`, applied by the shell as a layer
  filter, `listingFilters()`), so it is drawn once;
- the walking path to the nearest target of each set in the set's colour, labelled with the minutes in
  green / yellow / red; the paths lie on the ground under the 3D buildings like the heatmap's streets (above them),
  their labels on top;
- the transit legs of the computed routes in their line colours along the track, walking legs dotted along the
  streets, those of the Routes tab only, the hovered one on top and glowing.

**The homes stay on top in every mode.** [`layer-order.ts`](../../frontend/src/app/pages/map/layer-order.ts) lists the
topmost layers, bottom to top: the homes (rejected dots, the houses' light, the houses), then the focused home's
layers above. [`MapStateService.raiseTop()`](../../frontend/src/app/pages/map/map-state.service.ts) moves them to the top
(only when they are not already there) after each group is added and each style load, and tucks the zone view's ground lines (the heatmap's streets, then the home's walking paths: `UNDER_BUILDINGS`) just under its 3D buildings; a mode that moves its own
layers up (the zone view's service pins) calls it after. So no heatmap, zone fill, 3D building, pin, area shape or
line covers a home. Explore's pinned card has **⌖ Zone view**, which opens this view on the home. The right panel
shows "This home" and "Routes" (the same components and the same `HouseTravelStore` as the house page) above the zone panel, with a Walk / Transit / Both switch. The Zone bubble's
⛶ toggles full screen for the whole app.

The map's **right-click menu** ([`ContextMenuService`](../../frontend/src/app/pages/map/context-menu.service.ts#L25),
[`map-context-menu.ts`](../../frontend/src/app/pages/map/map-context-menu.ts)) opens at the click and shows the zone under it
(`GET /api/zone/at`). The shell registers "Open zone view"; over a home's marker (the house, its halo or a
rejected dot, found by [`listingAt()`](../../frontend/src/app/pages/map/map-shell.ts#L365)), "Open candidate page" for
that home; over a service (a POI layer, found by [`placeAt()`](../../frontend/src/app/pages/map/map-shell.ts#L373)),
"Open in Google Maps ↗", and the header names the service. Google Maps opens in a new tab
([`googleMapsUrl()`](../../frontend/src/app/components/google-maps.ts): a search for the service's name around its
spot, or a pin when it has no name). An entry with `visible` shows only when it applies. Modes can
[`register()`](../../frontend/src/app/pages/map/context-menu.service.ts#L30) more entries while they are active.

## Main flows

```mermaid
flowchart LR
  subgraph Agent["Agent (Claude Code / Codex) + find-home skill"]
    A1[scripts/findhome]
  end
  Sites[(listing sites)] -->|scripted scan| Scan[scanning.runner]
  Sites -->|browser| Agent
  A1 -->|HTTP| API[FastAPI :8200]
  Scan --> Repo[db.repo.ingest]
  API --> Repo
  Repo --> PG[(Postgres)]
  API --> Commute[domain.commute] --> Prov[providers] --> PG
  API --> Score[domain.scoring] --> PG
  PG --> Digest[digest] --> A1
  UI[Angular :4400] -->|/api proxy| API
  UI -->|Browser agent / job| Launcher[agentrun.launcher] --> Agent
  Agent -->|inbox files| Inbox[inbox import] --> Repo
```

```mermaid
flowchart LR
  Edit[YAML edit: user, UI or agent] --> Validate[schemas + cross-file checks]
  Validate -->|valid| Hash[new config_hash]
  Validate -->|invalid| Keep[previous bundle stays active, errors on /health]
  Hash --> Stale[scores and commute results of the old hash become stale]
  Stale --> Recompute[scores recompute / commute]
```

Writing to a landlord ([chat.md](chat.md)):

```mermaid
flowchart LR
  D[Listing page / Candidates w] -->|/chat/id?start=intro| C[Chat page]
  C -->|POST turn| S[chat.service: pack + your details + template]
  S --> L[launcher.start_turn: claude -p, resume] --> R[(alerts, message versions)]
  R --> C
  C -->|Mark as sent| ST[listing status contacted]
```

## Where the code lives

| Concern | File |
|---|---|
| App start, health, error mapping | [`api/main.py`](../../backend/src/findhome/api/main.py) |
| Listings, status, feedback | [`api/routers/listings.py`](../../backend/src/findhome/api/routers/listings.py) |
| Ingest endpoints | [`api/routers/ingest.py`](../../backend/src/findhome/api/routers/ingest.py) |
| Commute and score endpoints | [`api/routers/scoring.py`](../../backend/src/findhome/api/routers/scoring.py) |
| Config endpoints | [`api/routers/config.py`](../../backend/src/findhome/api/routers/config.py) |
| Sites and scans | [`api/routers/sites.py`](../../backend/src/findhome/api/routers/sites.py) |
| Runs and agent launch | [`api/routers/runs.py`](../../backend/src/findhome/api/routers/runs.py) |
| Jobs | [`api/routers/jobs.py`](../../backend/src/findhome/api/routers/jobs.py) |
| Chat page | [`api/routers/chat.py`](../../backend/src/findhome/api/routers/chat.py), [`chat/`](../../backend/src/findhome/chat/service.py) |
| Map GeoJSON | [`api/routers/map.py`](../../backend/src/findhome/api/routers/map.py) |
| Zones, search area, brush | [`api/routers/geo.py`](../../backend/src/findhome/api/routers/geo.py) |
| POIs on the map | [`api/routers/probe.py`](../../backend/src/findhome/api/routers/probe.py) |
| Connectivity matrix and refresh | [`api/routers/connectivity.py`](../../backend/src/findhome/api/routers/connectivity.py) |
| Zone analysis: facts, targets, heatmaps | [`api/routers/zone.py`](../../backend/src/findhome/api/routers/zone.py), [`zone/`](../../backend/src/findhome/zone/analysis.py) |
| SQL | [`db/repo.py`](../../backend/src/findhome/db/repo.py) |
