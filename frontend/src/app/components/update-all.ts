import { ChangeDetectionStrategy, Component, DestroyRef, computed, inject, output, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { PipelineRun, UpdateAll } from '../models';
import { STEP_INFO, elapsed, pipelineCost, runningStep } from '../pipeline-format';
import { ApiService, apiError } from '../services/api.service';
import { PipelineStrip } from './pipeline-strip';
import { SiteLogo } from './site-logo';
import { StatusChip } from './status-chip';

/** The totals of an update: new homes, homes read, ads closed, routes computed, cost, duration. */
export function updateTotals(runs: PipelineRun[]): { new: number; read: number; closed: number; routed: number; cost: number } {
  const n = (r: PipelineRun, step: string, key: string) => Number((r.steps as Record<string, { counts?: Record<string, number> }>)[step]?.counts?.[key] ?? 0);
  return {
    new: runs.reduce((t, r) => t + n(r, 'scan', 'new'), 0),
    read: runs.reduce((t, r) => t + n(r, 'details', 'changed') + n(r, 'details', 'unchanged') + n(r, 'scan', 'details_read'), 0),
    closed: runs.reduce((t, r) => t + n(r, 'status', 'changed') + n(r, 'scan', 'status_closed'), 0),
    routed: runs.reduce((t, r) => t + n(r, 'routes', 'done'), 0),
    cost: runs.reduce((t, r) => t + pipelineCost(r), 0),
  };
}

/**
 * Update all: starts every active site's pipeline at once and follows them in one panel, one row per site (its steps in
 * miniature, the running step and its time), then the totals. Sites already updating are reported, not restarted.
 */
@Component({
  selector: 'fh-update-all',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, PipelineStrip, SiteLogo, StatusChip],
  host: { style: 'display: contents' },
  template: `
  <button type="button" class="fh-btn-glow" [disabled]="busy() || running()" (click)="start()"
          title="Every active site's update at once: one agent per site in its own Chrome tab, the scripted site in the app">
    @if (busy() || running()) { <span class="spinner-border spinner-border-sm"></span> }Update all</button>
  @if (update(); as u) {
    <div class="fh-card fh-update-panel">
      <div class="d-flex align-items-center gap-2 mb-2">
        <b>Update all</b><span class="small text-body-secondary">{{ running() ? 'running for' : 'took' }} {{ took() }}</span>
        <a class="small ms-2" routerLink="/help/update">How an update works</a>
        <button type="button" class="btn-close btn-close-sm ms-auto" aria-label="Close" (click)="update.set(null)"></button>
      </div>
      @for (p of u.pipelines; track p.id) {
        <div class="fh-update-line">
          <fh-site-logo [slug]="p.site_slug" [withName]="true" />
          <fh-status-chip [status]="p.status" [label]="stepOf(p) ? label(stepOf(p)!) + ' · ' + since(p.steps[stepOf(p)!]?.started_at) : null" [title]="p.reason ?? null" />
          <fh-pipeline-strip [run]="p" />
          <span class="small">{{ since(p.started_at, p.finished_at) }}</span>
          @if (cost(p)) { <span class="small fh-mono">\${{ cost(p).toFixed(2) }}</span> }
          @if (p.reason) { <span class="small text-danger text-truncate" style="max-width: 40ch" [title]="p.reason">{{ p.reason }}</span> }
          <a class="small ms-auto" routerLink="/runs" [queryParams]="{ pipeline: p.id }">its runs →</a>
        </div>
      }
      @for (s of u.skipped; track s.site) {
        <div class="fh-update-line text-body-secondary"><fh-site-logo [slug]="s.site" [withName]="true" /><span class="small">{{ s.reason }}</span></div>
      }
      @if (totals(); as t) {
        <div class="fh-update-totals small mt-2">
          <span><b>{{ t.new }}</b> new homes</span><span><b>{{ t.read }}</b> pages read</span><span><b>{{ t.closed }}</b> ads closed</span>
          <span><b>{{ t.routed }}</b> homes with exact routes</span><span><b>\${{ t.cost.toFixed(2) }}</b></span>
        </div>
      }
    </div>
  }
  @if (error()) { <div class="fh-inline-err"><span>{{ error() }}</span><button type="button" class="btn-close btn-close-sm" aria-label="Dismiss" (click)="error.set('')"></button></div> }
  `,
})
export class UpdateAllButton {
  private api = inject(ApiService);
  readonly changed = output<void>();
  protected update = signal<UpdateAll | null>(null);
  protected busy = signal(false);
  protected error = signal('');
  protected running = computed(() => (this.update()?.pipelines ?? []).some((p) => p.status === 'running'));
  protected totals = computed(() => updateTotals(this.update()?.pipelines ?? []));
  protected took = computed(() => {
    const ps = this.update()?.pipelines ?? [];
    if (!ps.length) return '';
    const start = ps.map((p) => p.started_at).sort()[0];
    const end = this.running() ? null : ps.map((p) => p.finished_at ?? p.started_at).sort().slice(-1)[0];
    return elapsed(start, end);
  });
  protected stepOf = runningStep;
  protected label = (k: keyof typeof STEP_INFO) => STEP_INFO[k].label;
  protected since = (a?: string | null, b?: string | null) => elapsed(a, b);
  protected cost = (p: PipelineRun) => pipelineCost(p);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() { inject(DestroyRef).onDestroy(() => clearTimeout(this.timer)); }

  start(): void {
    this.busy.set(true);
    this.error.set('');
    this.api.updateAll().subscribe({
      next: (u) => { this.busy.set(false); this.update.set(u); this.changed.emit(); this.follow(); },
      error: (e) => { this.busy.set(false); this.error.set(apiError(e)); },
    });
  }

  private follow(): void {
    clearTimeout(this.timer);
    const u = this.update();
    if (!u || !this.running()) { if (u) this.changed.emit(); return; }
    this.timer = setTimeout(() => this.api.updateRun(u.update_id).subscribe({
      next: (r) => { this.update.set({ ...u, pipelines: r.pipelines }); this.follow(); },
      error: () => this.follow(),
    }), 3000);
  }
}
