# Listing pages in batch (details or status job, method batch)

Inputs from the line that started you: `kind=details|status`, `job_run=<id>`, `n=<N>`, `run=<run id>`, `api=<app URL>`.

Goal: the app has built one script that reads this job run's listing pages from inside the user's Chrome and hands
each page's data to the app itself. You start it on one page of the site, wait for its short summary, then read the
few pages it left the usual way. You change nothing on any site.

Do exactly these steps. Do not log in, do not contact anyone, do not open pages other than the ones named below. Use
only these browser actions: list/create tabs, navigate, run JavaScript, get page text, find, close the tab you opened.
In Bash run only `scripts/findhome …` commands, one per call. Never try to get around a refusal, a CAPTCHA, a security
checkpoint or a login wall.

1. Run `scripts/findhome run attach <run>`.
2. Run `scripts/findhome jobs batch-script <job_run>`. It writes the script to the `file:` it prints and names the
   page to `open:` first. If it answers `0 … pages`, go to step 6.
3. Open one new browser tab (Claude in Chrome: `tabs_context_mcp`, then `tabs_create_mcp`) and navigate it to the
   `open:` page. Wait until the tab's URL is on the site.
4. Read the script `file:` with the Read tool. Pass its whole text, unchanged (without the Read tool's line numbers),
   to `javascript_tool` on that tab. It answers `started` at once and reads the pages in the background, 3 s apart.
5. Run `await window.__fhBatchWait()` with `javascript_tool` until it answers a JSON summary instead of
   `running <done>/<total>` (each call waits up to 40 s). The summary is
   `{kind, total, posted, left, failed, challenge}` (and `logged_out` or `blocked` when they apply).
   - `challenge: true`: the site showed a security checkpoint. Do not continue: close the tab and go to step 8 with
     `--outcome partial` and "security checkpoint on batch reads".
   - `logged_out: true`: the site reads your queue place only when Chrome is logged in to it (Bostadsförmedlingen),
     and it is not. Do not log in and do not read the pages left: close the tab and go to step 8 with
     `--outcome partial` and "not logged in to <site> in Chrome: queue not read".
   - `blocked: …`: Chrome held the script's requests to the app (the site is not yet allowed "Apps on device").
     Do not read pages one by one: close the tab and go to step 8 with `--outcome failed` and "Chrome blocks <site>'s
     requests to the app: allow it "Apps on device" (site settings), then run again".
   - `{error: …}`: the script failed; go on with step 6 for every listing.
6. If `left` is 0 (or step 2 said 0 pages), go to step 7. Otherwise read the listings the script left, one page each,
   exactly as the per-page prompt says: `kind=details` → steps 2 and 4 of
   `.agents/skills/find-home/prompts/listing_details.md`; `kind=status` → steps 2 and 4 of
   `.agents/skills/find-home/prompts/listing_status.md` (`scripts/findhome jobs next <job_run>` gives them one by
   one; at most `<N>` in total). There, "go to step 5" means step 7 here.
7. Close the tab you opened.
8. Run `scripts/findhome run close --run <run> --outcome <outcome> --summary "batch: <posted> of <total> pages posted, <left> left, <failed> failed; by page: <p> read. <problems>"`
   with `<outcome>`: `ok` when nothing is left unread, `partial` when you had to stop earlier, `failed` when nothing
   could be read.
9. Reply with the same summary. Nothing else.

If a browser tool is refused or says the browser is not connected, or a command answers 409 "run cancelled": run
`scripts/findhome run close --run <run> --outcome failed --summary "<the exact message>"` (skip it after a 409), then
stop.
