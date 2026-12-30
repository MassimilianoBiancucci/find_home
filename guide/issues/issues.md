# Known issues

Known limits and pending fixes that an agent should know before touching an area, grouped by area. One entry per
open problem; delete it when fixed. Format: [skeleton](../../.agents/skills/guide/references/skeleton.md).

## Publishing

### Git history still holds personal data
**Impact: high before the repository is made public.** Older commits (4 of 28) contain the real workplace and partner
places and their coordinates in `config/locations.yaml`, in the tests and in the planning notes. The working tree is
clean (see [personal_data.md](../principles/personal_data.md)), but a public repository exposes every commit. Commit
author emails are real, and `tasks/` and some code comments name a private employer's repositories (`telia_env`).
**Fix direction:** publish from a fresh history (a new repository seeded with the current tree) or rewrite history
with `git filter-repo` into a new remote; decide first what to do with the author email and the employer references.
Check with `git log -p --all -S"<term>"`.

## Listing data

### An assignment on Bostadsförmedlingen is not detected
**Impact: medium.** The status step reads your queue place and whether you registered
([jobs.md](../architecture/jobs.md#your-place-in-a-queue)), and moves a registered home to `applied`. What happens
after (a viewing invitation, an offer, the home given to someone else) is on Mina sidor and in BF's e-mails, not on
the listing page, so `viewing`, `assigned_elsewhere` and an offer stay yours to set. The registrations themselves are
only seen on the pages of the passing open ads the step reads.
**Fix direction:** read Mina sidor's list of your registrations (logged in, like the queue) in the same step, and map
its states to your statuses.

### The same home on two sites can be two listings
**Impact: medium.** Ingest merges two ads only when their dedupe key matches exactly
([`dedupe_key()`](../../backend/src/findhome/domain/normalize.py#L118)). Qasa, and the Blocket Bostad ads it carries,
hides the house number, so a flat that is also on Samtrygg or HomeQ gets a second listing, with its own score, status
and feedback. The listing page only flags these as **Possible duplicates**
([`domain/duplicates.py`](../../backend/src/findhome/domain/duplicates.py)): about 50 pairs, three quarters of them
found by a Samtrygg link in the Qasa ad's text. Same-facts suspects in a new building can be different, identical flats.
**Fix direction:** decide how to group a confirmed pair (merge into one listing, or link them and hide one in
Candidates, with the differences between the ads shown), then apply it at ingest for the link signal.

### Some Bostadsförmedlingen ads have no public photo
**Impact: low.** About half the passing Bostadsförmedlingen ads (21 of 44 at gate A) show photo slots with an empty
`src`, also when logged in: the site publishes no photo. Their `photos_missing` issue is `not_in_source` once the page
was read ([`domain/issues.py`](../../backend/src/findhome/domain/issues.py)); no fix on our side.
**Fix direction:** none; recheck if the site starts serving them.

### A floor plan uploaded as a photo is not found
**Impact: low.** On Qasa only HomeQ cross-posts upload the plan as a `home_layout_picture`; a private landlord's
plan is an ordinary `home_picture`, and an upload has no caption or title to tell it apart
([`sites/qasa/NAVIGATION.md`](../../sites/qasa/NAVIGATION.md)). The details agent reads pages as text, so it records a
plan only when a link's text or an image's caption names it. Such a listing keeps its `floorplan_missing` issue
(`not_in_source` once the page was read) although its gallery shows the plan; an ad that says "På planritningen
ser du…" is the usual sign. An ad whose text says it has none ("Planritning saknas") gets that issue with the ad's
words instead ([`domain/issues.py`](../../backend/src/findhome/domain/issues.py)).
**Fix direction:** classify the photos of listings whose text names a plan with an image model, once per photo URL,
and move the plan from `photo_urls` to `floorplan_urls`.

### Bostadsförmedlingen ads never say whether the flat is furnished
**Impact: low.** The feed has no furnishing field and the ad pages do not state it (first-hand flats, let
unfurnished by convention), so `furnished` stays unknown and the listing shows no furnishing tag. Nothing infers it:
an unknown value is never guessed ([`sites/bostadsformedlingen/scanner.py`](../../sites/bostadsformedlingen/scanner.py)).
**Fix direction:** none needed unless furnishing enters the score; then a site-level rule in `site.yaml` that sets
first-hand Bostadsförmedlingen flats to unfurnished, stated as the site's convention.

## Nearby services

### Zone figures count the places you excluded
**Impact: low.** An exclusion changes homes only
([Excluded and chosen places](../architecture/config_and_locations.md#excluded-and-chosen-places)): the zone's services
index, its density and the "zone median" next to a home's walk still count the place.
**Fix direction:** pass the exclusions to [`targets_for()`](../../backend/src/findhome/zone/analysis.py) for zones too; every
zone near an excluded place then needs its indices computed again.

### A new OpenStreetMap id undoes an exclusion
**Impact: low.** Exclusions and choices name a place by its OpenStreetMap id
([`service_places.py`](../../backend/src/findhome/service_places.py)). When mappers redraw a place (a node becomes a
building), a POI fetch brings it back under a new id: it counts again, and the old entry reads "no longer in the data"
in the comparison panel. A choice falls back to the nearest place without a message.
**Fix direction:** after a fetch, match the missing ids by category, name and position (both are stored) and propose the
new id.

## Connectivity matrix

### Walks to a free-placed centroid are counted twice
**Impact: low.** With `centroids.strategy: stops` a centroid is a free point, not a stop. The comparison pass
([`derive()`](../../backend/src/findhome/domain/connectivity_derive.py#L36)) adds the home's walk to that point and
ResRobot's trip from it, which starts with its own walk to the boarding stop. A zone's minutes are therefore too high
by up to two circle radii (2 × `range_m`), the same for every zone.
**Fix direction:** keep the trip's first walk leg and boarding stop (`TravelResult.raw`), subtract that walk, and add
the home's network walk to the boarding stop instead.

## Agent launcher

### Browser runs need a connected Claude in Chrome extension
**Impact: medium.** The `browser_scan`, `site_onboarding` and `pet_agent_check` profiles drive your Chrome through
the Claude in Chrome extension ([`config/agent.yaml`](../../config/agent.yaml)). When the extension is not
connected or signed in to another claude.ai account, every browser tool answers "Browser extension is not
connected" and the run closes as `failed`; `claude --chrome` then `/chrome` shows the connection. The VS Code
launcher also needs Claude in Chrome turned on in the VS Code extension, otherwise its session has no browser tools.
File permissions in the profiles must use `Edit(<path>)` rules (they cover Write too); a `Write(<path>)` rule
alone was refused in a headless run.
**Fix direction:** keep `permission_denials` on the Runs page as the check after each profile change; a
connection check before launch (the CLI has no non-interactive one today) would turn these into a clear refusal.

### Page posts need Chrome's local network access per site
**Impact: low.** The details and status jobs' page scripts post a listing page's data from the site's origin to the
app on `127.0.0.1` ([`api/raw_cors.py`](../../backend/src/findhome/api/raw_cors.py)). Chrome asks the user before a
public site may reach an app on the device (site settings: Apps on device), once per site (Qasa, Samtrygg, bostad.stockholm.se); until the site is
allowed, the post times out after 10 s or fails at once. Page by page, the agent sends the data with
`jobs post-detail` instead; a batch read stops (`blocked`) and its run fails with the setup hint. That fallback costs more tokens and the browser tool masks
URLs with a query string (Samtrygg's `GetImage.ashx` photos), so a gallery read that way stays short. Setup and
symptoms: [agent-permissions.md](../documentation/agent-permissions.md#when-a-browser-run-goes-wrong).
**Fix direction:** a connection check at the start of a details run (one post from each site's page) that stops
the run with the setup hint instead of falling back page by page.

## Chat

### No batch generation yet
**Impact: low.** The Chat page's functions run on one listing at a time, when you ask
([`chat/service.py`](../../backend/src/findhome/chat/service.py)). Writing alerts or messages for many listings at once
(a job, or a step of the update pipeline) does not exist.
**Fix direction:** once the prompts are refined on single listings, a job over a subset that runs the alerts turn per
listing and stores its conversation, reusing `service.start_turn`.

### An edit of the chat system prompt reaches only new conversations
**Impact: low.** The CLI records the system prompt on a conversation's first turn and resends that record on every
resumed turn (`--system-prompt-snapshot`, on by default), even though each turn passes the current
[`system.md`](../../.agents/skills/find-home/prompts/contact/system.md) with `--system-prompt-file`
([`contact_chat` in agent.yaml](../../config/agent.yaml)). A change to `system.md` therefore shows only in
conversations started after it; the task templates (`alerts.md`, `message.md`, `refine.md`) are read on every turn.
**Fix direction:** start a new conversation after editing `system.md`. Passing `--system-prompt-snapshot off` would
apply edits at once, at the cost of one cache miss on the next turn of each open conversation.

### A model change or a long pause pays the conversation again
**Impact: low.** Resumed turns read the earlier ones from the prompt cache, which lasts about an hour. A turn after a
longer pause, or with a different model (the turn shows "cache lost"), pays the whole conversation as input once.
**Fix direction:** none needed at this size; keep one model per conversation when cost matters.

## Update pipeline

### An update does not survive a restart of the API
**Impact: medium.** The supervisor runs in the API process ([`run()`](../../backend/src/findhome/pipeline/supervisor.py#L135)).
When the API restarts (a reload after a code edit, a crash), the pipeline run is marked `failed` ("the app restarted
during this update", [`reconcile_stale()`](../../backend/src/findhome/pipeline/supervisor.py#L209)) and its next
steps never start, while the running step's agent goes on and is adopted by the watchdog. Nothing is lost (the next
update's details step reads what is left), but the update must be started again.
**Fix direction:** resume a pipeline at startup from `pipeline_runs.steps`: wait for the running step's run (its id
is recorded), then continue with the next step.

### A repeated update still pays for the whole browser scan
**Impact: medium.** Every update's scan step reads every result page of a browser site (Qasa 17 pages ≈ $0.80,
Samtrygg 11 pages ≈ $0.60), also when nothing is new: a second Update all minutes after the first cost $2.38, of
which $1.43 were the two scans ([`browser_scan_site.md`](../../.agents/skills/find-home/prompts/browser_scan_site.md)).
**Fix direction:** with the results sorted newest first, stop at the first result page whose cards are all known and
unchanged (the import already counts new and updated cards per page), and keep a full pass for a weekly or manual scan.

## Tests

### Tests read the provider keys and env file of the machine
**Impact: low.** [`secret()`](../../backend/src/findhome/core/settings.py#L45) loads the env files and reads keys from
the environment, also under pytest. With your own keys set (an OpenRouteService key, say), the registry adds that
provider and tests that expect only the example providers fail:
[`test_breaker_stops_after_three_errors`](../../backend/tests/unit/test_commute_breaker.py#L51) and
[`test_dry_run_counts_unique_calls`](../../backend/tests/unit/test_commute_breaker.py#L59) pass only with
`GOOGLE_MAPS_SERVER_KEY= ORS_API_KEY= TRAFIKLAB_RESROBOT_KEY=` set empty.
[`test_commute_dry_run_and_estimates`](../../backend/tests/db/test_api.py#L77) fails on the keys too, and without them
on its last assertion: it expects the listing digest to show minutes to a point, while the digest says "not computed
(no house analysis yet)" until the house analysis has run.
**Fix direction:** an autouse fixture in `conftest.py` that clears the provider key variables and skips
`_load_env_files()` for every test that does not set its own keys; the digest test runs the house analysis first, or
asserts the "not computed" line.

### A DB test scans the live Bostadsförmedlingen feed
**Impact: low.** `test_sites_and_scan_guards` ([`test_api.py`](../../backend/tests/db/test_api.py#L107)) posts
`/api/scans {"site": "all"}`, which fetches bostad.stockholm.se for real: the test needs the network and hangs as
long as the site answers slowly.
**Fix direction:** mock the scanner's HTTP client in that test (as `test_scan_qasa_with_mocked_http` does) or scan
with `dry_run` against a recorded feed.

