import { Component } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PIPELINE_STEPS, PipelineStepKey } from '../models';
import { STEP_INFO } from '../pipeline-format';

/** What each step reads and writes, and what it costs (measured on real runs, November 2026). */
const DETAIL: Record<PipelineStepKey, { reads: string; writes: string; cost: string; kind: 'free' | 'tokens' | 'calls' | 'requests' }> = {
  scan: { reads: 'the site\'s result pages (browser sites: up to 20 pages in your Chrome; Bostadsförmedlingen: one feed)',
    writes: 'new and changed listings, and every listed ad marked open', kind: 'tokens',
    cost: 'browser: about $0.04 per result page of 59 cards · script: requests only, and it also reads the new passing homes\' pages' },
  details: { reads: 'the page of each passing home that is new or misses data (move-in, photos, description, street number)',
    writes: 'the page\'s values; the agent adds only what the page\'s free text says, each with its quote', kind: 'tokens',
    cost: 'agent: about $0.08 and 24 s per listing · batch (Qasa): one script reads the pages in your Chrome, a few turns per run · script: requests only' },
  pets: { reads: 'the stored description of each passing home whose pet policy is still unknown',
    writes: 'yes / no / ask with the exact sentence, or unknown when the text says nothing', kind: 'tokens',
    cost: 'the keyword rules first (free), then Haiku, 10 descriptions per turn: cents per run' },
  status: { reads: 'the page of each due ad: not listed by the scan, or not confirmed for 7 days', kind: 'tokens',
    writes: 'open, let, removed or gone, with the evidence; closed homes leave Candidates', cost: 'agent: about $0.06 per listing · batch (Qasa, Samtrygg): one script, a few turns per run' },
  analysis: { reads: 'the address of each passing home of the update, and the local walking and transit data', kind: 'free',
    writes: 'walks to services and stops, transit access, the free estimate of the minutes to your points, then the scores', cost: 'free, 1-2 s per home' },
  routes: { reads: 'the homes of the update scoring at or above the threshold (0.70)', kind: 'calls',
    writes: 'one ResRobot itinerary per point, then the score again with exact minutes', cost: 'about 4 calls per home, free when a neighbour\'s routes are cached (~100 m)' },
  score: { reads: 'every listing of the update', writes: 'its score under your current configuration', kind: 'free', cost: 'free' },
};

/**
 * "How an update works": the pipeline of a site, Update all, the rules and thresholds, what happens on a failure and
 * where to change it. The text follows guide/architecture/pipeline.md.
 */
@Component({
  selector: 'fh-help-update',
  imports: [RouterLink],
  template: `
  <div class="fh-page-head">
    <a class="btn btn-sm btn-outline-secondary" routerLink="/sites">← Sites</a>
    <h1>How an update works</h1>
  </div>
  <div class="fh-help">
    <p class="lead">An <b>update</b> brings one site up to date: it finds the new homes, reads their pages, settles their pet
      policy, checks which ads closed, measures each home from its address, computes exact routes for the best ones and
      scores everything. Each site has its own <b>pipeline</b> of seven steps, always in this order.</p>

    <h2>1 · The pipeline of a site</h2>
    <div class="fh-hflow">
      @for (k of steps; track k; let last = $last) {
        <div class="fh-hbox" [style.--c]="info[k].colour">
          <div class="fh-hbox-head"><span class="fh-hbox-n">{{ $index + 1 }}</span>{{ info[k].label }}
            <span class="fh-hcost" [class]="'fh-hcost k-' + detail[k].kind">{{ kindLabel[detail[k].kind] }}</span></div>
          <div><b>Reads</b> {{ detail[k].reads }}</div>
          <div><b>Writes</b> {{ detail[k].writes }}</div>
          <div class="fh-hbox-cost">{{ detail[k].cost }}</div>
        </div>
        @if (!last) { <span class="fh-harrow" aria-hidden="true">→</span> }
      }
    </div>
    <p>The order matters: the details need the listings the scan found; the status check is smaller after the scan, since
      every ad the scan lists is open; the analysis needs the address and the move-in date the details read; the routes
      need a score to pick the best homes; the last score counts everything.</p>

    <h2>2 · Update all</h2>
    <div class="fh-hlanes">
      <div class="fh-hlane"><b>Qasa</b><span>agent in its own Chrome tab: scan → details → pets → status, then the app</span></div>
      <div class="fh-hlane"><b>Samtrygg</b><span>another agent, another tab, at the same time</span></div>
      <div class="fh-hlane"><b>Bostadsförmedlingen</b><span>in the app: the feed and its pages by script, no tokens</span></div>
    </div>
    <p><b>Update all</b> starts every site's pipeline at once: one agent per site, each in its own tab of your Chrome, and
      the scripted site in the app. A site's steps follow each other; different sites run side by side, because each job
      allows one running run per site. The whole update takes about as long as the slowest site.</p>

    <h2>3 · The rules and thresholds</h2>
    <ul>
      <li><b>Details</b>: only homes that pass your hard filters and are new or miss data; a home already read is read
        again only after 15 days (the step's <i>again after</i>). Homes you rejected are never read again.</li>
      <li><b>Pets</b>: only homes still <i>unknown</i>; every yes, no or ask needs the exact sentence; your own answer
        always wins over the agent, the site and the keyword rules.</li>
      <li><b>Status</b>: only what the scan did not list, or what nobody confirmed in 7 days
        (<code>ad_status.stale_after_days</code>). Bostadsförmedlingen has no status step: its scan reads the site's
        complete feed, marks every listed ad open and closes the ads missing from it, so no ad is ever due for a check.
        Telling a let flat from a removed ad among its closed ones is the manual "Ad status check by script" job.</li>
      <li><b>Batch reads</b> (details and status, method <i>batch</i>): the agent opens one page of the site and runs one
        script that fetches the listing pages from your Chrome, 3 s apart, reads them with the site's own readers and hands
        them to the app; it leaves to the agent only the pages it could not read fully (a Qasa description kept out of the
        page's HTML). Samtrygg reads its details page by page: its amenities are drawn by the page's JavaScript.</li>
      <li><b>Exact routes</b>: homes scoring at least <b>0.70</b> (the step's <i>score ≥</i>); below it the free estimate
        counts, and the listing page's Routes card has a button.</li>
      <li><b>The Commute card</b> on the listing page is a manual check of every time window (about 240 ResRobot calls for one
        home): it is never part of an update nor of the score.</li>
    </ul>

    <h2>4 · When something fails</h2>
    <div class="fh-hfail">
      <span class="fh-hstate ok">scan done</span><span>→</span><span class="fh-hstate ok">details done</span><span>→</span>
      <span class="fh-hstate bad">pets failed</span><span>→</span><span class="fh-hstate off">status not run</span><span>…</span>
    </div>
    <p>What the finished steps wrote stays: each step writes whole records. The site's next steps do not start, and the
      update says which step failed and why (an agent that ended with an error, a run still going 10 minutes past its
      time limit, a page the site refused). Other sites go on. The next update picks up by itself: its details step finds
      the homes this one left unread, because they are still new or missing data. <b>Cancel</b> stops the running step
      the same way. An update does not survive a restart of the app: start it again.</p>

    <h2>5 · Where to change it</h2>
    <ul>
      <li><b>Show pipeline</b> on a site's card: turn steps on or off and change their settings; <b>Save</b> writes the
        <code>pipeline:</code> section of <code>sites/&lt;site&gt;/site.yaml</code>.</li>
      <li>The defaults of every step: <code>config/agent.yaml</code> → <code>pipeline.defaults</code>.</li>
      <li>Every run of an update is on the <a routerLink="/runs">Runs</a> page, grouped under its update.</li>
    </ul>
  </div>
  `,
  styles: [`
    .fh-help { max-width: 1100px; }
    .fh-help h2 { font-size: 1.05rem; margin: 22px 0 10px; color: var(--fh-violet); }
    .fh-hflow { display: flex; flex-wrap: wrap; align-items: center; gap: 6px; row-gap: 12px; margin-bottom: 10px; }
    .fh-hbox { width: 220px; align-self: stretch; padding: 10px 12px; border-radius: 14px; border: 1.5px solid var(--c); background: var(--fh-panel);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 14%, transparent); font-size: 0.78rem; display: flex; flex-direction: column; gap: 4px; }
    .fh-hbox-head { display: flex; align-items: center; gap: 6px; font-weight: 700; font-size: 0.9rem; }
    .fh-hbox-n { width: 20px; height: 20px; border-radius: 50%; background: var(--c); color: #fff; font-size: 0.72rem; display: inline-flex; align-items: center; justify-content: center; }
    .fh-hbox-cost { color: var(--fh-muted); margin-top: auto; }
    .fh-harrow { color: var(--fh-muted); font-weight: 700; }
    .fh-hcost { margin-left: auto; font-size: 0.66rem; padding: 1px 8px; border-radius: 999px; border: 1.5px solid currentColor; }
    .fh-hcost.k-free { color: var(--fh-good); } .fh-hcost.k-tokens { color: var(--fh-violet); } .fh-hcost.k-calls { color: var(--fh-blue); }
    .fh-hlanes { display: flex; flex-direction: column; gap: 6px; margin-bottom: 8px; }
    .fh-hlane { display: grid; grid-template-columns: 180px 1fr; gap: 10px; padding: 6px 12px; border-radius: 12px; background: var(--fh-sub);
      border-left: 4px solid var(--fh-violet); font-size: 0.85rem; }
    .fh-hfail { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 8px; font-size: 0.8rem; }
    .fh-hstate { padding: 2px 10px; border-radius: 999px; border: 1.5px solid; }
    .fh-hstate.ok { color: var(--fh-good); } .fh-hstate.bad { color: var(--fh-bad); } .fh-hstate.off { color: var(--fh-muted); border-style: dashed; }
  `],
})
export class HelpUpdatePage {
  protected steps = PIPELINE_STEPS;
  protected info = STEP_INFO;
  protected detail = DETAIL;
  protected kindLabel: Record<string, string> = { free: 'free', tokens: 'tokens', calls: 'ResRobot calls', requests: 'requests' };
}
