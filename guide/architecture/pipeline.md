# Architecture: the update pipeline

An **update** brings one site up to date: find its new and changed listings, read their pages, decide their pet
policy, check which ads closed, measure the homes, compute exact routes for the best ones and score everything. Each
site has its own **pipeline**, a fixed sequence of seven steps declared in its `site.yaml`. A step can be turned off
and has its own settings; the order never changes. The pipeline runs on demand only (`POST /api/sites/{slug}/update`,
`findhome update <site>`, or every site at once with **Update all**), supervised by the API process, one pipeline at
a time per site. See
[introduction.md](introduction.md) for the components and [jobs.md](jobs.md) for the jobs the steps start.

```mermaid
flowchart LR
  S[scan] --> D[details] --> P[pets] --> T[status] --> A[analysis] --> R[routes ≥ min_score] --> C[score]
```

## The pipeline in `site.yaml`

```yaml
pipeline:
  scan:     {on: true, method: browser, pages: 20}
  details:  {on: true, method: agent, n: 40, refresh_days: 15}
  pets:     {on: true}
  status:   {on: true, method: agent, n: 30}
  analysis: {on: true}
  routes:   {on: true, min_score: 0.70}
  score:    {on: true}
```

A step's settings are `config/agent.yaml` `pipeline.defaults`, overridden key by key by the site's `pipeline:`
([`site_pipeline()`](../../backend/src/findhome/pipeline/config.py#L45)). The `scan`, `details` and `status` methods
default to what the site allows: `script` where the site may be read by script (`SiteConfig.script_scan()`), else the
browser agent; a browser scan's `pages` default to the site's `scan.browser.default_pages`. The site schema
([`site.schema.json`](../../config/schemas/site.schema.json)) refuses an unknown step or key, and the loader refuses a
method the site does not allow and a pipeline on an origin-only site
([`pipeline_errors()`](../../backend/src/findhome/pipeline/config.py#L63)).

**Steps a site does without.** [`not_applicable()`](../../backend/src/findhome/pipeline/config.py#L32) lists the steps
that are not part of a site's pipeline, with the reason: they are never run, the site's `pipeline:` may not set them
(the loader refuses it), the pipeline page shows the reason instead of a switch and never saves them, and a pipeline
run records them `off` with that note. Today one rule: **no status step on a site whose scan reads a complete feed**
(`ad_status.feed_complete_min` in `site.yaml`), **unless its pages tell more when read logged in**
(`scan.browser.batch_reads.status`). Such a scan fetches every open ad of the region in one response, marks every
listed ad open and closes the ads missing from it ([jobs.md](jobs.md#ad-status)), so after a scan no ad is ever due:
an open ad is in the feed, a closed one is not. Bostadsförmedlingen keeps a status step all the same, `batch` with
`every_update: true`: it reads, in your Chrome logged in to bostad.stockholm.se, your place in the queue of every
passing open ad and whether you registered ([jobs.md](jobs.md#your-place-in-a-queue)), logging Chrome in by email
when it finds you logged out and your login is in `config/site_logins.env` ([jobs.md](jobs.md#logging-chrome-in-by-email)); the place moves as people
register, so every passing open ad is read at each update, not only the due ones. A feed with errors or fewer ads than the
minimum closes nothing, so a bad feed never closes good homes. Telling a let flat from a removed ad among the closed
ones is the job `listing_status_script`, run by hand from the Jobs page (no tokens, 3 s per page); it changes nothing
for the search, since a closed home is hidden either way.

| Step | What it does | Runs | Costs |
|---|---|---|---|
| `scan` | `script`: the scripted scan, which also reads the new passing homes' pages; `browser`: the `browser_scan` agent in your Chrome, `pages` result pages, `model` | a scan run, or an agent run (its scan run gets the pipeline id after it) | requests, or tokens |
| `details` | the site's passing homes that are new or miss data (`missing_fields`), read again only when their last read is `refresh_days` old; never homes you rejected | `listing_details`: `agent` (page by page), `batch` (one script, [below](#batch-reads)) or `listing_details_script` | tokens, or requests |
| `pets` | `pet_text` on the site's passing homes still `unknown` with a stored description: the keyword rules first, the agent for the rest | `pet_text` | tokens (small model) |
| `status` | the status job's own subset (due ads: not listed by the last scan, or stale) on the site; with `every_update: true`, every passing open ad | `listing_status`: `agent`, `batch` or `listing_status_script` | tokens, or requests |
| `analysis` | the pipeline's listings: coordinates, the house analysis of the passing ones, then their scores ([`refresh_rows()`](../../backend/src/findhome/rescore.py#L141)) | in the app | free |
| `routes` | exact routes to your points for the pipeline's homes scoring ≥ `min_score`, then their new scores ([`compute_routes()`](../../backend/src/findhome/routes_exact.py#L57)) | in the app | ResRobot calls |
| `score` | every listing of the pipeline scored under the current config | in the app | free |

A job step takes the job's own settings (its subset, order, launcher) with the step's overrides: `sites` is always the
pipeline's site, `n` and `model` come from the step ([`_job_run()`](../../backend/src/findhome/pipeline/steps.py#L12)).
**The pipeline's listings** are the site's listings seen by its scan or changed since the pipeline started
([`listings()`](../../backend/src/findhome/pipeline/supervisor.py#L257)).

## Batch reads

With `method: batch` the details or status step starts the profile `listing_details_batch` / `listing_status_batch`
([`listing_batch.md`](../../.agents/skills/find-home/prompts/listing_batch.md)) instead of one agent read per page.
The agent runs `findhome jobs batch-script <job_run>`: the app builds a script for the job run's queued items
([`batch_script()`](../../backend/src/findhome/jobs/batch.py#L97), `GET /api/job-runs/{id}/batch-script`) holding the
site's own `detail_extract.js` or `status_check.js`. Run on any open page of the site, the script fetches each listing
page (same origin, your cookies, 3 s apart, one retry on a network error), parses it with `DOMParser`, runs the reader
on the parsed page and posts the result to `POST /api/inbox/raw` as the reader does on an open page; the app records
the item as usual. It runs in the background (the browser tool gives up on a call after 45 s) and the agent reads only
its summary (`await window.__fhBatchWait()`: posted, left, failed, challenge, logged_out, blocked). A page whose read misses a
field the site requires, or whose status is `unknown`, is not posted: its item stays queued and the agent reads that
page the usual way. A security checkpoint stops the batch, and so does a status read that needs your login and finds
you logged out (`logged_out`). With your email login set up (`site.yaml` `auth.login`, `config/site_logins.env`), the
agent logs Chrome in once and runs the batch again ([jobs.md](jobs.md#logging-chrome-in-by-email)); otherwise, or when
the login fails, the run ends `partial`, "not logged in" with how to fix it, and the rest of the update goes on. A first
post to the app that gets no answer in 10 s stops it too (`blocked`): Chrome holds every request of a site you have
not allowed "Apps on device" (its site settings), and the run fails with that message. Once a post went through, a
slow answer (a floor plan PDF to render, other updates running) only leaves that page to the agent, after 60 s.

A site allows it in `site.yaml` `scan.browser.batch_reads` (`details: {require: [...]}`, `status: {}`); the loader
refuses `method: batch` elsewhere. Gate G3 decided where: Qasa details (a description kept as a flight reference is
required, so those pages go to the agent) and status; Samtrygg status only (its amenities and facts are rendered by the
page's JavaScript, absent from the fetched HTML).

## Running it

```mermaid
sequenceDiagram
  participant UI as Sites page / CLI
  participant API as /api/sites/{slug}/update
  participant SV as supervisor (task)
  participant ST as step
  participant DB as pipeline_runs
  UI->>API: POST update
  API->>DB: insert running (one per site, else 409)
  API->>SV: start the task
  loop each enabled step, in order
    SV->>DB: steps.<step> running
    SV->>ST: run the step (settings)
    ST->>ST: start its run (pipeline id on it), wait for its end
    ST-->>SV: counts, run ids, cost or StepFailed
    SV->>DB: steps.<step> done / skipped / failed
  end
  SV->>DB: ok / partial / failed / cancelled, reason
```

| Step | Code |
|---|---|
| Start, one at a time per site | [`start()`](../../backend/src/findhome/pipeline/supervisor.py#L90) |
| The steps in order, the failure rule | [`run()`](../../backend/src/findhome/pipeline/supervisor.py#L135) |
| Each step | [`steps.py`](../../backend/src/findhome/pipeline/steps.py) (`STEP_FNS`) |
| Wait for an agent step, stuck detection | [`wait_agent()`](../../backend/src/findhome/pipeline/supervisor.py#L221) |
| The pipeline id on a run | [`link()`](../../backend/src/findhome/pipeline/supervisor.py#L71) |
| Cancel | [`cancel()`](../../backend/src/findhome/pipeline/supervisor.py#L180) |
| A run left by a previous process | [`reconcile_stale()`](../../backend/src/findhome/pipeline/supervisor.py#L209) |

- **Agent steps** start their agent through the launcher (CLI launcher), then wait for its run to end, looking every
  3 s, and for its process to exit (`launcher.following()`): the agent's `run close` marks the run before its last
  turn, and the final cost is saved when the process ends. The launcher's follower and the watchdog ([agent_contract.md](agent_contract.md#runs)) mark the agent run;
  `ok` and `partial` count as done (`partial` makes the pipeline `partial`), anything else fails the step with the
  run's status and summary. A run that has not ended 10 minutes after its profile's `timeout_min` is cancelled and
  the step fails as stuck. The agent's cost is added to the step (`cost_usd`).
- **In-app steps** (scripted scan and jobs, analysis, routes, score) run inside the supervisor's task.
- **A step with nothing to do** is `skipped` with a note ("nothing to read", "nothing due"); its job run closes `ok`.
- **On failure** the finished steps' work stays (each step writes whole records), the site's next steps are
  `not_run`, and the pipeline run is `failed` with `<step>: <reason>` and the count of new listings left unread; the
  next update's details step finds them (new or missing data), so no flag is needed. Other sites are not affected.
- **Cancel** (`POST /api/pipelines/{id}/cancel`) cancels the running step's agent run (as the Runs page's Cancel does)
  or job run; the next steps do not start.
- **One at a time per site.** A unique index allows one `running` pipeline run per site; a second Update is refused
  (409) with the running one's id and step. Two sites update side by side: the jobs allow one running execution per
  job and site ([jobs.md](jobs.md#the-subset)).

## Update all

`POST /api/update-all` ([`start_all()`](../../backend/src/findhome/pipeline/supervisor.py#L121)) starts the pipeline of
every site an update can run on (active, scanned, with a scan method:
[`updatable()`](../../backend/src/findhome/pipeline/supervisor.py#L84)) under one **update id**
(`pipeline_runs.update_id`, [`025_update_all.sql`](../../backend/migrations/025_update_all.sql)). A site already
updating is reported under `skipped`, not restarted. The sites run side by side: each browser site's agents in their own
Chrome tab, the scripted site in the API process; the job guard per site and the launcher's lock per profile and site
keep them apart. `GET /api/updates/{update_id}` returns its pipeline runs. The Sites page's **Update all** button
([`fh-update-all`](../../frontend/src/app/components/update-all.ts)) opens a panel with one line per site (its
steps in miniature, the running step and its time, cost, reason) and the totals (new homes, pages read, ads closed,
homes with exact routes, cost, duration), following `GET /api/updates/{id}` every 3 s. Nothing restarts by itself; a
stuck step fails its own site only. CLI: `findhome update --all [--wait]`.

```mermaid
flowchart LR
  UA[Update all] --> B[Bostadsförmedlingen: in the app]
  UA --> Q[Qasa: agents, own Chrome tab]
  UA --> S[Samtrygg: agents, own Chrome tab]
  B --> T[totals under one update id]
  Q --> T
  S --> T
```

## The pipeline page

`/sites/<slug>/pipeline` ([`site-pipeline.ts`](../../frontend/src/app/pages/site-pipeline.ts)), opened by a site card's
**Show pipeline**: the seven steps as boxes in their colours, joined by arrows, left to right. Each box has its switch
(an off step is dimmed, its arrows dashed), its settings as fields (method among those the site allows, model for agent
steps, pages, per run, again after N days, the routes threshold) and what it costs. While an update runs, its boxes
light up step by step (state, elapsed time, counts, reason), from `GET /api/pipelines/{id}` every 3 s. **Save**
writes the `pipeline:` section of `site.yaml` (`PUT /api/sites/{slug}/pipeline`): each step's switch and method, and
only the settings that differ from the defaults ([`toOwn()`](../../frontend/src/app/pages/site-pipeline.ts#L21)),
through [`apply_site_ops()`](../../backend/src/findhome/config/writer.py#L161), which keeps the file's comments and
validates the whole config set on a copy first (a disallowed method is refused, the file stays). **Reset to defaults**
removes the section. **Show YAML** shows the section Save writes. `GET /api/sites/{slug}/pipeline` returns the
effective steps, the site's own section, the defaults, the methods the site allows and its latest run.

## How an update works (info page)

`/help/update` ([`help-update.ts`](../../frontend/src/app/pages/help-update.ts)), linked from the Sites page, the
pipeline page and the Update all panel, explains this page to the user in the app's look: the seven steps with what each
reads, writes and costs (measured: a browser result page about $0.04, a details read about $0.08 and 24 s, a status
check about $0.06, routes about 4 ResRobot calls per home, cached per ~100 m), why the steps of a site follow each other
and sites run side by side, the rules and thresholds, what a failure keeps and where to change the settings. Its
diagrams are HTML boxes in the step colours (`STEP_INFO` in [`pipeline-format.ts`](../../frontend/src/app/pipeline-format.ts)),
no diagram library. Keep it in line with this page.

## Records

`pipeline_runs` ([`024_pipeline_runs.sql`](../../backend/migrations/024_pipeline_runs.sql)): `site_slug`, `status`
running / ok / partial / failed / cancelled, `trigger`, `settings` (the effective pipeline when it started), `steps`
(per step: `state` waiting / off / running / done / skipped / failed / cancelled / not_run, `started_at`,
`finished_at`, `counts`, `note`, `reason`, `agent_run`, `job_run`, `scan_run`, `cost_usd`, `agent_status`), `reason`.
`scan_runs`, `agent_runs` and `job_runs` carry a nullable `pipeline_run_id`: a step's runs are the usual rows, one per
step, grouped by that id.

API ([`api/routers/pipelines.py`](../../backend/src/findhome/api/routers/pipelines.py)): `POST /api/sites/{slug}/update`,
`GET /api/pipelines?site=` (newest first, with the step order and what each step costs), `GET /api/pipelines/{id}`
(the run, its steps and its scan, agent and job runs), `POST /api/pipelines/{id}/cancel`. CLI:
`findhome update <site> | --all [--wait]` ([`update()`](../../backend/src/findhome/cli/main.py#L160)).

A manual scan (`findhome scan`, `POST /api/scans`, the `browser_scan` agent started from the Runs page) starts only
the scan: nothing is chained after it. The jobs run by hand from the Jobs page as before.

## Where the code lives

| Concern | Code |
|---|---|
| Effective settings, validation, the threshold | [`pipeline/config.py`](../../backend/src/findhome/pipeline/config.py) |
| Supervisor | [`pipeline/supervisor.py`](../../backend/src/findhome/pipeline/supervisor.py) |
| Steps | [`pipeline/steps.py`](../../backend/src/findhome/pipeline/steps.py) |
| API | [`api/routers/pipelines.py`](../../backend/src/findhome/api/routers/pipelines.py) |
| Defaults | [`config/agent.yaml`](../../config/agent.yaml) `pipeline.defaults` |
| Tests | [`tests/db/test_pipeline.py`](../../backend/tests/db/test_pipeline.py), [`tests/config/test_config.py`](../../backend/tests/config/test_config.py) |
