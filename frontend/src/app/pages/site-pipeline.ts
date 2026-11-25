import { Component, DestroyRef, OnInit, computed, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { SiteLogo } from '../components/site-logo';
import { StatusChip } from '../components/status-chip';
import { PIPELINE_STEPS, PipelineRun, PipelineStepKey, PipelineStepSettings, SitePipeline } from '../models';
import { STATE_LABEL, STEP_INFO, elapsed, pipelineCost, stepCounts } from '../pipeline-format';
import { ApiService, apiError } from '../services/api.service';
import { ToastService } from '../services/toast.service';

type Form = Record<PipelineStepKey, PipelineStepSettings>;
const MODELS = ['haiku', 'sonnet', 'opus'];
/** The settings each step has (besides on / off), in display order. */
const FIELDS: Record<PipelineStepKey, (keyof PipelineStepSettings)[]> = {
  scan: ['method', 'pages', 'model'], details: ['method', 'model', 'n', 'refresh_days'], pets: ['model', 'n'],
  status: ['method', 'model', 'n'], analysis: [], routes: ['min_score'], score: [],
};

/** What Save writes: each step's on / off and method, plus only the settings that differ from the defaults. */
export function toOwn(form: Form, defaults: Form): Partial<Form> {
  const out: Partial<Form> = {};
  for (const k of PIPELINE_STEPS) {
    const f = form[k] ?? {};
    if (f.na) continue;                           // not part of this site's pipeline: never written
    const step: PipelineStepSettings = { on: f.on !== false };
    if (f.method) step.method = f.method;
    for (const key of FIELDS[k]) {
      if (key === 'method' || f[key] == null) continue;
      if (!usesAgent(k, f) && key === 'model') continue;
      if (key === 'pages' && f.method !== 'browser') continue;
      if (f[key] !== defaults[k]?.[key]) (step as Record<string, unknown>)[key] = f[key];
    }
    out[k] = step;
  }
  return out;
}

/** The YAML lines of the `pipeline:` section, one flow map per step as in site.yaml. */
export function toYaml(own: Partial<Form>): string {
  const lines = ['pipeline:'];
  for (const k of PIPELINE_STEPS) {
    const v = own[k];
    if (!v) continue;
    const body = Object.entries(v).map(([a, b]) => `${a}: ${b}`).join(', ');
    lines.push(`  ${(k + ':').padEnd(10)}{${body}}`);
  }
  return lines.join('\n');
}

function usesAgent(k: PipelineStepKey, f: PipelineStepSettings): boolean {
  return k === 'pets' || (k === 'scan' ? f.method === 'browser' : (k === 'details' || k === 'status') && (f.method === 'agent' || f.method === 'batch'));
}

/**
 * A site's update pipeline as boxes connected by arrows, in the fixed order. Each box: the step's switch, its
 * settings (with what they cost) and, while or after an update, its live state. Save writes the `pipeline:` section of
 * sites/<slug>/site.yaml (validated first); Reset removes it (back to config/agent.yaml pipeline.defaults).
 */
@Component({
  selector: 'fh-site-pipeline',
  imports: [DatePipe, FormsModule, RouterLink, SiteLogo, StatusChip],
  template: `
  <div class="fh-page-head">
    <a class="btn btn-sm btn-outline-secondary" routerLink="/sites">← Sites</a>
    <h1 class="d-flex align-items-center gap-2"><fh-site-logo [slug]="slug()" size="lg" />{{ data()?.name ?? slug() }} · update pipeline</h1>
    @if (last(); as p) {
      <fh-status-chip [status]="p.status" [title]="p.reason ?? null" />
      <span class="small text-body-secondary" [title]="p.started_at | date: 'medium'">
        {{ p.status === 'running' ? 'running for ' + since(p.started_at) : 'last update ' + (p.started_at | date: 'd MMM HH:mm') + ' · ' + since(p.started_at, p.finished_at) }}
        @if (cost()) { · \${{ cost().toFixed(2) }} }</span>
      <a class="small" routerLink="/runs" [queryParams]="{ pipeline: p.id }">its runs →</a>
    }
    <span class="ms-auto d-flex gap-2">
      @if (running()) {
        <button type="button" class="fh-btn-ghost t-bad" (click)="cancel()">Cancel update</button>
      } @else {
        <button type="button" class="fh-btn-glow" [disabled]="busy() || dirty()" (click)="update()"
                [title]="dirty() ? 'Save your changes first' : 'Run this pipeline now'">Update</button>
      }
    </span>
  </div>
  @if (error()) { <div class="alert alert-danger py-1 small" style="white-space:pre-wrap">{{ error() }}</div> }
  @if (last()?.reason; as r) { <div class="alert alert-warning py-1 small">{{ r }}</div> }

  @if (data(); as d) {
    <div class="fh-pflow">
      @for (k of steps; track k; let last = $last) {
        @let f = form()[k];
        @let run = last_()?.steps?.[k];
        <section [class]="'fh-pbox st-' + (run?.state ?? 'none') + (f.on === false ? ' off' : '')" [style.--c]="info[k].colour">
          <header>
            <span class="fh-pbox-n">{{ $index + 1 }}</span><b>{{ info[k].label }}</b>
            @if (!f.na) {
            <label class="form-check form-switch ms-auto mb-0" [title]="f.on === false ? 'Off: skipped' : 'On'">
              <input class="form-check-input" type="checkbox" [attr.aria-label]="info[k].label + ' on'" [ngModel]="f.on !== false" (ngModelChange)="set(k, 'on', $event)" />
            </label>
            }
          </header>
          <p class="fh-pbox-what">{{ info[k].what }}</p>
          @if (f.na) {
            <div class="fh-pna"><b>Not part of this site's update.</b> {{ f.na }}.</div>
          } @else {
          @for (key of fields[k]; track key) {
            @if (show(k, key)) {
              <div class="fh-pfield">
                <span>{{ fieldLabel[key] }}</span>
                @if (key === 'method') {
                  <select class="form-select form-select-sm" [attr.aria-label]="info[k].label + ' method'" [ngModel]="f.method" (ngModelChange)="set(k, 'method', $event)" [disabled]="f.on === false">
                    @for (m of methods(k); track m) { <option [value]="m">{{ methodLabel[m] ?? m }}</option> }
                  </select>
                } @else if (key === 'model') {
                  <select class="form-select form-select-sm" [attr.aria-label]="info[k].label + ' model'" [ngModel]="f.model" (ngModelChange)="set(k, 'model', $event)" [disabled]="f.on === false">
                    @for (m of models; track m) { <option [value]="m">{{ m }}</option> }
                  </select>
                } @else {
                  <input class="form-control form-control-sm" type="number" [attr.aria-label]="info[k].label + ' ' + fieldLabel[key]"
                         [min]="key === 'min_score' ? 0 : 1" [max]="key === 'min_score' ? 1 : key === 'pages' ? d.pages_max : 200" [step]="key === 'min_score' ? 0.05 : 1"
                         [ngModel]="f[key]" (ngModelChange)="set(k, key, $event === null || $event === '' ? null : +$event)" [disabled]="f.on === false" />
                }
              </div>
            }
          }
          <div class="fh-pcost" title="What this step costs">{{ costOf(k) }}</div>
          }
          @if (run && run.state !== 'waiting') {
            <div class="fh-plive">
              <span class="fh-chip" [class]="'fh-chip fh-tone-' + tone(run.state)">{{ stateLabel[run.state] }}{{ run.state === 'running' ? ' · ' + since(run.started_at) : '' }}</span>
              @if (counts(k)) { <span class="small">{{ counts(k) }}</span> }
              @if (run.reason) { <span class="small text-danger">{{ run.reason }}</span> }
              @if (run.note) { <span class="small text-body-secondary">{{ run.note }}</span> }
            </div>
          }
        </section>
        @if (!last) { <span class="fh-parrow" [class.off]="f.on === false || form()[steps[$index + 1]].on === false" aria-hidden="true"></span> }
      }
    </div>

    <div class="d-flex flex-wrap align-items-center gap-2 mt-3">
      <button type="button" class="fh-btn-glow" [disabled]="!dirty() || busy()" (click)="save()">Save to site.yaml</button>
      <button type="button" class="fh-btn-ghost" [disabled]="busy()" (click)="reset()" title="Remove this site's pipeline section: every step back to config/agent.yaml pipeline.defaults">Reset to defaults</button>
      <button type="button" class="fh-btn-ghost" (click)="yamlOpen.set(!yamlOpen())">{{ yamlOpen() ? 'Hide' : 'Show' }} YAML</button>
      @if (dirty()) { <span class="small text-warning">unsaved changes</span> }
      <span class="small text-body-secondary ms-auto">sites/{{ slug() }}/site.yaml · defaults in config/agent.yaml <code>pipeline.defaults</code> ·
        <a routerLink="/help/update">How an update works</a></span>
    </div>
    @if (yamlOpen()) { <pre class="fh-pre fh-mono small mt-2">{{ yaml() }}</pre> }
  }
  `,
  styles: [`
    .fh-pflow { display: flex; flex-wrap: wrap; align-items: stretch; gap: 0; row-gap: 14px; }
    .fh-pbox { width: 200px; border-radius: 14px; padding: 10px 12px; background: var(--fh-panel); border: 1.5px solid var(--c);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--c) 14%, transparent), 0 6px 18px -10px var(--c); display: flex; flex-direction: column; gap: 6px; }
    .fh-pbox header { display: flex; align-items: center; gap: 6px; }
    .fh-pbox-n { width: 20px; height: 20px; border-radius: 50%; background: var(--c); color: #fff; font-size: 0.72rem; font-weight: 700;
      display: inline-flex; align-items: center; justify-content: center; }
    .fh-pbox-what { font-size: 0.75rem; color: var(--fh-muted); margin: 0; min-height: 2.2em; }
    .fh-pbox.off { opacity: 0.45; box-shadow: none; border-style: dashed; }
    .fh-pbox.st-running { animation: fh-pglow 1.4s ease-in-out infinite; }
    .fh-pbox.st-failed { border-color: var(--fh-bad); box-shadow: 0 0 0 3px rgba(229, 62, 62, 0.2); }
    .fh-pfield { display: grid; grid-template-columns: 70px 1fr; align-items: center; gap: 6px; font-size: 0.75rem; }
    .fh-pcost { font-size: 0.7rem; color: var(--fh-muted); margin-top: auto; }
    .fh-pna { font-size: 0.72rem; color: var(--fh-muted); }
    .fh-plive { display: flex; flex-direction: column; gap: 2px; border-top: 1px dashed var(--fh-muted); padding-top: 4px; }
    .fh-parrow { align-self: center; width: 26px; height: 2px; background: var(--fh-muted); position: relative; margin: 0 4px; }
    .fh-parrow::after { content: ''; position: absolute; right: -2px; top: -4px; border: 5px solid transparent; border-left-color: var(--fh-muted); }
    .fh-parrow.off { background: repeating-linear-gradient(90deg, var(--fh-muted) 0 4px, transparent 4px 8px); }
    @keyframes fh-pglow { 50% { box-shadow: 0 0 0 5px color-mix(in srgb, var(--c) 30%, transparent), 0 6px 22px -6px var(--c); } }
  `],
})
export class SitePipelinePage implements OnInit {
  private api = inject(ApiService);
  private toast = inject(ToastService);
  readonly slug = input.required<string>();
  protected data = signal<SitePipeline | null>(null);
  protected form = signal<Form>({} as Form);
  private saved = signal('');
  protected last_ = signal<PipelineRun | null>(null);
  protected error = signal('');
  protected busy = signal(false);
  protected yamlOpen = signal(false);
  protected steps = PIPELINE_STEPS;
  protected info = STEP_INFO;
  protected fields = FIELDS;
  protected models = MODELS;
  protected stateLabel = STATE_LABEL;
  protected fieldLabel: Record<string, string> = { method: 'method', pages: 'pages', model: 'model', n: 'per run', refresh_days: 'again after (days)', min_score: 'score ≥' };
  protected methodLabel: Record<string, string> = { script: 'script (app)', browser: 'browser agent', agent: 'agent, page by page', batch: 'batch in Chrome' };
  protected last = computed(() => this.last_());
  protected running = computed(() => this.last_()?.status === 'running');
  protected cost = computed(() => pipelineCost(this.last_()));
  protected own = computed(() => (this.data() ? toOwn(this.form(), this.data()!.defaults) : {}));
  protected yaml = computed(() => toYaml(this.own()));
  protected dirty = computed(() => !!this.data() && JSON.stringify(this.own()) !== this.saved());
  protected since = (a?: string | null, b?: string | null) => elapsed(a, b);
  protected counts = (k: PipelineStepKey) => stepCounts(this.last_()?.steps?.[k]);
  private timer?: ReturnType<typeof setTimeout>;

  constructor() { inject(DestroyRef).onDestroy(() => clearTimeout(this.timer)); }
  ngOnInit(): void { this.load(); }

  load(): void {
    this.api.sitePipeline(this.slug()).subscribe({
      next: (d) => {
        this.data.set(d);
        const f = structuredClone(d.steps) as Form;
        this.form.set(f);
        this.saved.set(JSON.stringify(toOwn(f, d.defaults)));
        this.last_.set(d.last);
        this.follow();
      },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  /** While an update runs, its boxes light up step by step. */
  private follow(): void {
    clearTimeout(this.timer);
    const p = this.last_();
    if (!p || p.status !== 'running') return;
    this.timer = setTimeout(() => this.api.pipelineRun(p.id).subscribe({
      next: (r) => { this.last_.set(r); this.follow(); },
      error: () => this.follow(),
    }), 3000);
  }

  methods(k: PipelineStepKey): string[] { return (this.data()?.methods as Record<string, string[]> | undefined)?.[k] ?? []; }
  show(k: PipelineStepKey, key: keyof PipelineStepSettings): boolean {
    const f = this.form()[k];
    if (key === 'pages') return f.method === 'browser';
    if (key === 'model') return usesAgent(k, f);
    return true;
  }
  costOf(k: PipelineStepKey): string {
    const f = this.form()[k];
    if (k === 'scan' || k === 'details' || k === 'status') return f.method === 'script' ? 'requests only, no tokens'
      : f.method === 'batch' ? `a few turns (${f.model ?? 'sonnet'}): one script reads the pages` : `tokens per page (${f.model ?? 'sonnet'})`;
    if (k === 'pets') return `tokens (${f.model ?? 'haiku'}), keyword rules free`;
    if (k === 'routes') return 'ResRobot calls (cached per ~100 m)';
    return 'free (local)';
  }
  tone(s: string): string { return s === 'done' ? 'good' : s === 'failed' ? 'bad' : s === 'running' ? 'run' : 'muted'; }

  set(k: PipelineStepKey, key: keyof PipelineStepSettings, v: unknown): void {
    this.form.update((f) => ({ ...f, [k]: { ...f[k], [key]: v } }));
  }

  save(): void {
    this.busy.set(true);
    this.api.saveSitePipeline(this.slug(), this.own()).subscribe({
      next: () => { this.busy.set(false); this.error.set(''); this.toast.show('Pipeline saved to site.yaml', 'good', 4000); this.load(); },
      error: (e) => { this.busy.set(false); this.error.set(apiError(e)); },
    });
  }

  reset(): void {
    this.busy.set(true);
    this.api.saveSitePipeline(this.slug(), null).subscribe({
      next: () => { this.busy.set(false); this.error.set(''); this.toast.show('Pipeline back to the defaults', 'good', 4000); this.load(); },
      error: (e) => { this.busy.set(false); this.error.set(apiError(e)); },
    });
  }

  update(): void {
    this.busy.set(true);
    this.api.updateSite(this.slug()).subscribe({
      next: (r) => { this.busy.set(false); this.last_.set(r.pipeline); this.follow(); },
      error: (e) => { this.busy.set(false); this.error.set(apiError(e)); },
    });
  }

  cancel(): void {
    const p = this.last_();
    if (!p) return;
    this.api.cancelPipeline(p.id).subscribe({ next: () => this.follow(), error: (e) => this.error.set(apiError(e)) });
  }
}
