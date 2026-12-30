# Architecture: jobs

A **job** is a named, reusable analysis over a chosen subset of listings. The Jobs page lists one row per job;
each time a job runs it creates an **execution** with one reviewable result per listing (before, after, the quoted
evidence, the outcome) that can be undone. Types register in
[`jobs/registry.py`](../../backend/src/findhome/jobs/registry.py) and get a seeded `jobs` row.

| Job | Kind | What it does |
|---|---|---|
| `pet_keywords` | in-app | re-runs the pet wording rules ([config_and_locations.md](pets.md)) on the subset, e.g. after `config/pet_rules.yaml` changed; never above the agent, the site or you, never resolves a conflict |
| `pet_text` | agent | the passing homes whose pet policy is `unknown` and that have a stored description: the keyword rules first (free), then a small model (Haiku) reads the stored descriptions 10 at a time, no browser, and records yes / no / ask with the sentence ([below](#the-pet-check-on-stored-descriptions)) |
| `pet_agent_check` | agent | the agent opens each listing in your Chrome, finds the exact pet sentence and records yes / no / ask with the quote (unknown when the page says nothing); results apply at once |
| `listing_details` | agent | browser sites: the agent opens each listing's own page; the site's `detail_extract.js` hands the page's data to the app, and the agent adds only what is still missing from the free text, each value with its quote (below) |
| `listing_details_script` | in-app | scripted sites (Bostadsförmedlingen): reads each listing's page again with the scanner's `enrich`, in the background, 3 s apart, no tokens |
| `listing_status` | agent | browser sites: the agent opens each listing's page; the site's `status_check.js` hands the app the ad status (open, let, removed, not found) with its evidence and the current price ([below](#ad-status)) |
| `routes_exact` | in-app | the homes scoring at or above the routes threshold whose minutes to your points are still estimates: one ResRobot itinerary per point, then a new score ([below](#exact-routes-for-the-best-homes)); the preview counts the calls |
| `listing_status_script` | in-app | scripted sites (Bostadsförmedlingen): reads the page of each listing whose applications closed, to tell a let flat from a removed ad (`ad_status` rules in `site.yaml`), no tokens |

## Tables

| Table | Holds |
|---|---|
| `jobs` | `key`, `type`, `label`, `settings` (`subset`, `n` per execution, `launcher`, `model`), `enabled`; seeded by [`013_jobs.sql`](../../backend/migrations/013_jobs.sql), [`017_listing_details_job.sql`](../../backend/migrations/017_listing_details_job.sql) and [`018_ad_status.sql`](../../backend/migrations/018_ad_status.sql) |
| `job_runs` | one execution: `status` running / ok / partial / error / cancelled, the frozen `settings`, `sites` (the subset's sites, `NULL` = every site; [`021_job_sites.sql`](../../backend/migrations/021_job_sites.sql)), `counts` by outcome, `agent_run_id` |
| `job_items` | one listing of one execution: `state` queued / leased / done / undone / skipped, `before`, `after`, `evidence`, `page_url`, `outcome` changed / unchanged / conflict / skipped / error / gone / unread / translated, `note`, `usage` (the tokens the agent spent on it) |

## The subset

One filter for every job type ([`subset_sql()`](../../backend/src/findhome/jobs/subset.py)): `sites`,
`origin_sites`, `pet_status`, `pet_source`, `status` (default: not rejected or archived), `new_since`,
`passes_hard_filters`, `short_ids`, `exclude_checked_within_days` (uses `listings.pet_checked_at`, so a listing
the agent or you checked recently is skipped), `missing_fields` (no move-in, neither a date nor "now", no photos, no description, no street
number, or a page never read), `exclude_details_checked_within_days` (`attributes.details_checked_at`), `agent_run`
(the listings a browser scan run saw), `ad_status_in` (a source, on the chosen `sites`, in one of these ad statuses),
`not_seen_since_last_scan` (a source the site's last completed scan did not list), `min_score` (scoring at or above,
under the current config), `reach_estimated` (some minutes to your points are still estimates: the house analysis'
`scores.estimated`), `status_due` (a source on the
chosen sites whose status was never checked, was last confirmed more than `agent.yaml` `ad_status.stale_after_days`
ago, or that the last scan did not list and no check followed that scan; with `ad_status_in` both conditions hold for
the same source, so the closed old source of a reposted ad never makes the open one due. "Not listed" leaves a minute
of margin: a browser scan's run row is created when its first page is imported, just after that page's cards were
marked seen; [`subset_sql()`](../../backend/src/findhome/jobs/subset.py#L34)) and `order` (`score_desc`, `newest`, `oldest`). The first `n`
matches are frozen into `job_items` when the execution starts ([`create_run()`](../../backend/src/findhome/jobs/service.py#L105));
`POST /api/jobs/{key}/preview` counts the matches before you start.

**One running execution per job and site.** `create_run()` refuses a new execution while one of the same job runs
on an overlapping set of sites (`job_runs.sites`; no sites means every site), so Qasa's and Samtrygg's details or
status runs go side by side while a second run on the same site is refused with the site's name. The launcher
already allows one agent per profile and site, or per job run.

## An agent execution

```mermaid
sequenceDiagram
  participant UI as Job page
  participant API as /api/jobs
  participant L as launcher
  participant AG as Agent (Claude in Chrome)
  UI->>API: POST /api/jobs/pet_agent_check/run {settings, launcher}
  API->>API: job_run running, subset frozen into ≤ n job_items
  API->>L: start(pet_agent_check, {job_run, n}, cli | vscode)
  loop until nothing is left
    AG->>API: findhome jobs next <job_run> (10 min lease)
    API-->>AG: short id, URL, current pet status
    AG->>AG: open the page, find the pet sentence
    AG->>API: findhome jobs submit <job_run> <id> --pet ask --evidence "…"
    API->>API: set_pet(source agent), job_item before/after/outcome
  end
  AG->>API: findhome run close --outcome ok|partial|failed
```

| Step | Code |
|---|---|
| Start, launch the agent | [`POST /api/jobs/{key}/run`](../../backend/src/findhome/api/routers/jobs.py) |
| Next listing, with a lease | [`next_item()`](../../backend/src/findhome/jobs/service.py#L265) |
| Record the answer through the pet precedence | [`submit()`](../../backend/src/findhome/jobs/service.py#L314), [`set_pet()`](../../backend/src/findhome/db/repo.py) |
| Close executions whose agent ended early | [`finalize_agent_runs()`](../../backend/src/findhome/jobs/service.py#L174) |
| Undo one item | [`undo()`](../../backend/src/findhome/jobs/service.py#L354) |
| Prompt and profile | [`pet_agent_check.md`](../../.agents/skills/find-home/prompts/pet_agent_check.md), `pet_agent_check` in `config/agent.yaml` |

`submit` requires a quote for yes, no and ask. An answer that ranks below the listing's current source (your own
answer) is recorded as `unchanged` with a note. Undo puts back the `before` value only when nobody changed the
listing's pet status since the job; otherwise it is refused and the listing is changed on its own page. A changed
pet status, and its undo, scores the listing again at once, so a `no` is rejected without a recompute
([pets.md](pets.md#statuses-and-sources)).

The execution ends when `jobs next` finds nothing left (`ok`), when you cancel it (which also stops its agent run's
process, exactly as the run drawer's Cancel does, and refuses that run's later `jobs next` and `jobs submit` with
409), or when its agent run ends
first (`partial` with listings left, `error` when the agent failed). The agent run appears on the Runs page with
the job run nested under it.

## The pet check on stored descriptions

The details jobs store a listing's description in full (`description_excerpt`, up to 10 000 characters), so most pet
answers need no page: `pet_text` reads that text. When it starts ([`POST /api/jobs/pet_text/run`](../../backend/src/findhome/api/routers/jobs.py)),
[`keywords_first()`](../../backend/src/findhome/jobs/service.py#L224) runs the wording rules on every queued item
and closes the ones they decide (note "keyword rules"); the agent (profile `pet_text`, Haiku by default, only
`findhome run|jobs` commands, no browser) gets the rest with `findhome jobs next <job_run> --batch 10`
([`next_batch()`](../../backend/src/findhome/jobs/service.py#L253): up to 10 leased items, each with its title and
description), and submits each with `jobs submit … --pet … --evidence "<sentence>"` as above. Its default subset:
passing, `pet_status` unknown, `has_description`, not checked in 30 days, best first
([`023_pet_text_job.sql`](../../backend/migrations/023_pet_text_job.sql)). Prompt:
[`pet_text.md`](../../.agents/skills/find-home/prompts/pet_text.md).

`pet_agent_check` stays a manual job for what the stored text cannot answer: a home without a stored description,
or whose page or a document may state the policy (only that job opens the page).

## The details jobs

In an update a site's details and status steps may read in batch instead (one script for the job run's pages,
[pipeline.md](pipeline.md#batch-reads)); the job, its items and the page posts are the same.

A browser site's listing page is read by its `sites/<site>/detail_extract.js`, which the agent runs on the open page
with `window.FH_POST = {api, site, run, job_run}`. The script posts its result to `POST /api/inbox/raw` (kind
`detail`; only from the site's own origin and for an open agent run, see
[agent_contract.md](agent_contract.md#file-inbox-agents-without-api-access)), so the page's data never passes
through the agent's context. [`raw_detail()`](../../backend/src/findhome/jobs/details.py#L191) maps it with the site's
`detail_to_listing`, writes only the values the page had (a missing value never overwrites a stored one), merges
`attributes`, sets `details_checked_at`, and records the item: `changed` / `unchanged` with before and after,
`gone` (the ad is gone), `unread` (the page state could not be read) or `translated` (the run stops). The answer to
the agent names the fields still missing ([`missing_in()`](../../backend/src/findhome/jobs/details.py#L68): move-in,
photos, floor plan, description, street number, balcony, furnishing, build year). A floor plan is not listed when the ad's text
says it has none ("Planritning saknas", [`says_no_floorplan()`](../../backend/src/findhome/domain/issues.py#L40)).
For those, the agent reads the page's free text and sends each value with its
quote (`findhome jobs submit <job_run> <id> --fields-file f.json`,
[`submit_details()`](../../backend/src/findhome/jobs/details.py#L267)): move-in and contract dates, contract terms,
deposit, max tenants, other costs, floor, balcony, furnishing, sleeping alcove, the build year (`build_year`: a
year from 1800 to 3 years ahead the page states, "Byggår 1954"; a renovation year or a decade is not one), pets (through the pet precedence, source
agent), and floor plans (`floorplan_urls`: the URLs of plans a link's text or an image's caption names, the quote being
that text; each is stored in `attributes.floorplans` with its kind from the URL). A value without a quote is refused. `--gone` records a missing ad; `findhome jobs post-detail` posts a page's
data from the CLI when the page could not post (Chrome's local network access, the app down). After each page post and each
set of quoted values the listing is refreshed at once (the passing ones get their house analysis, then every one
its score: [`refresh_listings()`](../../backend/src/findhome/rescore.py#L184)), so a move-in date read on the page
rejects or admits the home without a recompute. A Qasa page read also
sets the source's ad status (`ad_status_of()` in its `scanner.py`: `Home.status`, or no Home object). Undo
([`undo_details()`](../../backend/src/findhome/jobs/details.py#L317)) puts back the fields an item changed, only while
the listing still holds the values it wrote.

**In an update.** The pipeline's details step starts this job on its site's passing homes that are new or miss data
([pipeline.md](pipeline.md)); a manual browser scan chains nothing.

**Scripted sites.** `listing_details_script` runs in the API process in the background
([`run_details_script()`](../../backend/src/findhome/jobs/details.py#L354)): each item's page is read by the site's
scanner, the run closes `ok` when every item is done, and the touched listings are refreshed (analysis of the
passing ones, then the score).

## Ad status

Every source (`listing_sources`) has an `ad_status`: `open` (you can apply), `unknown` (never checked),
`applications_closed` (page still there, applications over), `rented`, `removed` or `not_found`, with
`status_checked_at` and `status_evidence` (`{rule, value, http, url_final, …}`); every change is a row of
`source_status_events` (`from_status`, `to_status`, `evidence`, `actor` scan / job / user), written only when the
status changes ([`_bulk_ad_status()`](../../backend/src/findhome/db/repo.py#L246)). Nothing is deleted. A listing is
**open** while any of its sources is open or unknown, computed per request
([`AD_OPEN_SQL`](../../backend/src/findhome/db/repo.py#L242)), so a flat let on one site but open on another stays.
`GET /api/listings` hides closed listings by default (`closed=exclude | include | only`); Candidates has a "Hide
closed" toggle, a status pill on closed rows and a clock at the end of a row whose status is stale (`ad_stale`:
still open, but no open source confirmed in `stale_after_days`), the listing page a pill per source (evidence and check time on
hover) and the status history. Your own workflow status (`listing_status_events`: shortlisted, rejected …) is a
different thing.

```mermaid
stateDiagram-v2
  [*] --> unknown: imported, never checked
  unknown --> open: listed by a scan / status check
  open --> applications_closed: missing from a complete feed
  applications_closed --> rented: page "Bostaden är förmedlad"
  applications_closed --> removed: redirect to "annonsen är inte längre tillgänglig"
  open --> rented: Samtrygg 410 + "Uthyrd"
  open --> removed: Qasa archived, Samtrygg 410
  open --> not_found: Qasa no Home object, 404
  applications_closed --> open: back in the feed
  rented --> open: listed again by a scan
```

How each status is set, cheapest first:
- **Scans, free** ([`feed_status()`](../../backend/src/findhome/scanning/runner.py#L251)): every source a scan lists is
  `open`. A site whose scanner reads the whole region in one response (Bostadsförmedlingen: `scanner.feed_ids`) and
  whose `site.yaml` sets `ad_status.feed_complete_min` closes its open or unknown sources missing from a complete
  feed (`feed_missing_status`, `applications_closed`); a feed with errors or fewer ads than the minimum closes
  nothing. Such a site's update has no status step: the scan already settles every ad
  ([pipeline.md](pipeline.md#the-pipeline-in-siteyaml)). Browser scans: every source on an imported result page is `open` ([`inbox.py`](../../backend/src/findhome/inbox.py)).
- **`listing_status` (agent)**: the default subset is the passing listings on Samtrygg and Qasa that are open or
  unknown and whose status is due (`status_due`: never checked, not confirmed in `stale_after_days` (7), or not
  listed by the last scan and not checked since; [`019_status_due.sql`](../../backend/migrations/019_status_due.sql)). Gate E showed why both:
  with a two-week-old scan, "not listed by the last scan" alone found nothing while 9 of 10 Qasa ads had closed. The agent runs `sites/<site>/status_check.js` with `FH_POST`;
  the script posts `{status, evidence, price?}` to `POST /api/inbox/raw` (kind `status`) and
  [`apply_status()`](../../backend/src/findhome/jobs/status.py#L40) sets the status (an `unknown` result never
  overwrites a known one, outcome `unread`), re-reads the rent of an open ad (re-scored when it changed) and records
  the item (`ad_status.<site>` and `rent_sek` in before / after). `findhome jobs post-detail --kind status` is the
  fallback. Undo ([`undo_status()`](../../backend/src/findhome/jobs/status.py#L86)) puts back the status and rent
  while the source still has what the item set. The rules per site are in the scripts' headers (Samtrygg: HTTP 410
  + badge, 404, JSON-LD availability; Qasa: no Home object, `Home.status`, the overlay text; robots meta is no
  signal).
- **`listing_status_script` (in-app)**: [`page_status()`](../../backend/src/findhome/jobs/status.py#L122) applies the
  site's `ad_status` rules (`removed_url`, `box_selector` + `box` prefixes, a deadline in the past) to the listing
  page, following redirects, 3 s apart.
- **In an update**: the pipeline's status step starts `listing_status` (or the script) on its site, with this
  job's subset ([pipeline.md](pipeline.md)).

### Your place in a queue

Bostadsförmedlingen's listing pages say more when you are logged in: "Din preliminära plats just nu: N av M" (the
place your queue time gives you among the M who registered), "Du har anmält intresse" (you registered, "Din kötid"),
or "Du kan inte anmäla intresse på detta objekt". The last one is not a full list: BF caps nobody per home. Its
causes are your three registrations at once ("Du har uppnått max antal samtidiga intresseanmälningar", every listing
until one ends), this home's conditions (income, age, household), or an unpaid fee.

```mermaid
sequenceDiagram
  participant ST as status step (batch)
  participant CH as your Chrome (logged in)
  participant JS as status_check.js
  participant API as /api/inbox/raw
  ST->>CH: one script over the passing open ads
  CH->>JS: each fetched page (your cookies)
  JS-->>API: {status: open, queue: {place, of, registered, can_apply, reason}}
  API->>API: apply_status → apply_queue: attributes.queue, registered → applied
  Note over JS: logged out ("För att anmäla intresse"): the batch stops; the agent may log Chrome in (below)
```

[`status_check.js`](../../sites/bostadsformedlingen/status_check.js) reads the ad status (the `site.yaml`
`ad_status` rules) and the queue. A home you registered on shows no place on its page ("Din kötid" only): the script
then reads Mina sidor once (`/minasidor/`, one card per registration with "Köplats: N av M" and the home's link) and
takes that home's card; [`apply_queue()`](../../backend/src/findhome/jobs/status.py#L90) stores
`attributes.queue` (`place`, `of`, `registered`, `can_apply`, `reason`: `registered`, `open`, `max_applications` or
`conditions`, `queue_since`, `checked_at`) and, when you registered, sets the listing to `applied` from an earlier
status ([`APPLIED_FROM`](../../backend/src/findhome/jobs/status.py#L86): new, shortlisted, contacted, viewing, on hold;
never one you set later, never rejected), with actor `system`. The job item records the place and the status in
before / after, and its undo puts the status back. The listing page shows the place among the key facts (BF only),
and Candidates has a Queue column.

### Logging Chrome in by email

Logged out, the batch stops at its first page. Its summary carries `login`: `available` when the site has an
email-and-password login (`site.yaml` `auth.login`) and your email and password are in the gitignored
`config/site_logins.env`; `not_configured` when the site has one but the file does not hold it; `none` otherwise. It
also carries a `hint` the run's summary repeats (put your email login in `config/site_logins.env`, or log in to the site
in Chrome). With `available`, the agent logs Chrome in once per job run
([`listing_batch.md`](../../.agents/skills/find-home/prompts/listing_batch.md) step 5a), then runs the batch again.

```mermaid
sequenceDiagram
  participant AG as status agent
  participant API as app
  participant CH as your Chrome tab
  participant LP as login page (login001.stockholm.se)
  AG->>API: findhome jobs site-login (one per job run)
  API-->>AG: login script with a one-time code, the page to open
  AG->>CH: open /minasidor/ → redirects to the login page
  AG->>LP: run the login script
  LP->>LP: no form yet: open "Logga in med e-post och lösenord"
  AG->>LP: run the login script again
  LP->>API: GET /api/site-login/<code> (this origin only, once, 5 min)
  API-->>LP: email and password (read from site_logins.env now)
  LP->>LP: fill the form, submit (never twice in this tab)
  LP-->>CH: back on bostad.stockholm.se, logged in
  AG->>CH: run the batch script again
```

The password never passes through the agent: the script it runs holds only the code, the app answers the code once,
within 5 minutes, only to the login page's origin, and the agent's profiles deny `Read(./config/*.env)`. The app reads
`site_logins.env` only when a login script asks for it and never loads it into its environment (the agents it starts
inherit that environment). A refused login is not retried: back on the form after a submit, the script answers
`refused` with the page's message, and the run ends `partial`. A second `site-login` for the same job run is refused.

| Step | Code |
|---|---|
| The site's login, your credentials, the hint | [`login_cfg()`](../../backend/src/findhome/jobs/login.py#L36), [`credentials()`](../../backend/src/findhome/jobs/login.py#L41), [`hint()`](../../backend/src/findhome/jobs/login.py#L54) |
| One code per job run; the password once, to the login origin | [`issue()`](../../backend/src/findhome/jobs/login.py#L76), [`take()`](../../backend/src/findhome/jobs/login.py#L94) |
| The login script | [`SCRIPT`](../../backend/src/findhome/jobs/login.py#L108), [`script()`](../../backend/src/findhome/jobs/login.py#L149) |
| API | [`job_site_login()`](../../backend/src/findhome/api/routers/jobs.py#L167) `POST /api/job-runs/{id}/site-login?run=`, [`site_login_credentials()`](../../backend/src/findhome/api/routers/jobs.py#L191) `GET /api/site-login/{code}` |
| CORS for the login origin | [`login_origins()`](../../backend/src/findhome/api/raw_cors.py#L16) |
| CLI | [`jobs_site_login()`](../../backend/src/findhome/cli/main.py#L494) `findhome jobs site-login <job_run>` (writes `runs/login/<job_run>.js`) |

## Exact routes for the best homes

Every home is scored with the free estimate of its minutes to your points. The ones scoring at or above the routes
threshold (`config/agent.yaml` `pipeline.defaults.routes.min_score`, 0.70) deserve exact minutes:
[`compute_routes()`](../../backend/src/findhome/routes_exact.py#L57) asks ResRobot for one itinerary per point
(`trips_to`, cached per ~100 m cell for `routing_ttl_days`, so a neighbour's routes are free), refreshes the house
scores (the reach turns exact) and scores the homes again. The second score is the true one and may fall below the
threshold. It never spends more than `providers.yaml` `budget.max_routing_calls_per_run`: a home whose calls would
pass the budget is left for later. With `dry` it only counts the calls.

The `routes_exact` job ([`022_routes_exact_job.sql`](../../backend/migrations/022_routes_exact_job.sql)) runs it in
the background, one home per item ([`run_routes_job()`](../../backend/src/findhome/routes_exact.py#L103)): subset
passing, `reach_estimated`, best first; `min_score` defaults to the threshold when the job sets none. Its preview
adds `calls`, what the next execution's first `n` homes would spend. Items record the score before and after;
there is nothing to undo (the routes are only more data). The listing page's Routes card says when a home is at or
above the threshold with its routes still to compute (`GET .../location` → `routes.due`).

## Where the code lives

| Concern | File |
|---|---|
| Types | [`jobs/registry.py`](../../backend/src/findhome/jobs/registry.py) |
| Subset filter | [`jobs/subset.py`](../../backend/src/findhome/jobs/subset.py) |
| Executions, agent protocol, undo | [`jobs/service.py`](../../backend/src/findhome/jobs/service.py) |
| Details jobs: page posts, free-text values, undo | [`jobs/details.py`](../../backend/src/findhome/jobs/details.py) |
| Status jobs: page posts, the page rules, undo | [`jobs/status.py`](../../backend/src/findhome/jobs/status.py) |
| Ad status storage and the open rule | [`db/repo.py`](../../backend/src/findhome/db/repo.py) (`set_ad_status`, `mark_seen_open`, `close_missing`) |
| Exact routes: the step and its job | [`routes_exact.py`](../../backend/src/findhome/routes_exact.py) |
| API | [`api/routers/jobs.py`](../../backend/src/findhome/api/routers/jobs.py) |
| CLI | `findhome jobs list|next|submit` in [`cli/main.py`](../../backend/src/findhome/cli/main.py) |
| Tests | [`tests/db/test_jobs.py`](../../backend/tests/db/test_jobs.py) |
