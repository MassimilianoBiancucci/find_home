import { ChangeDetectionStrategy, Component, DestroyRef, ElementRef, inject, input, output, signal } from '@angular/core';
import { RecomputePlan, RecomputeScope, RecomputeStatus } from '../models';
import { ApiService, apiError } from '../services/api.service';

const SCOPES: { scope: RecomputeScope; label: string; hint: string }[] = [
  { scope: 'new', label: 'Recompute new listings', hint: 'Homes not rejected that have no score for the current config, or pass without their transport and services analysis' },
  { scope: 'active', label: 'Recompute all active', hint: 'Every home not rejected (by your filters or by you): analyses when missing, then scores' },
  { scope: 'all', label: 'Recompute every listing', hint: 'Every listing, rejected ones included: analyses of the passing homes when missing, then scores' },
];

/** "1 analysis · ~2 s" style counts of a dry run. */
export function planLines(p: RecomputePlan): string[] {
  const n = (v: number, one: string, many = `${one}s`) => `${v} ${v === 1 ? one : many}`;
  return [
    n(p.listings, 'listing') + ' scored',
    n(p.analyses, 'house analysis', 'house analyses') + (p.analyses ? ` (local, about ${p.seconds} s)` : ''),
    n(p.geocode, 'geocoder call') + (p.geocode ? ' (Nominatim, free)' : ''),
    n(p.resrobot, 'ResRobot call'),
  ];
}

/**
 * Recompute scores as a split button: the main part recomputes the new listings, the menu the active ones or all.
 * Every choice first asks the server what it would do (a dry run) and opens a confirmation with those counts.
 */
@Component({
  selector: 'fh-recompute-button',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="fh-split">
    <button type="button" class="btn btn-sm btn-outline-primary" [disabled]="!!running() || busy()" [title]="scopes[0].hint" (click)="ask('new')">
      @if (running(); as rc) { <span class="spinner-border spinner-border-sm me-1"></span>{{ progress(rc) }} }
      @else { @if (busy()) { <span class="spinner-border spinner-border-sm me-1"></span> }Recompute new }
    </button>
    <button type="button" class="btn btn-sm btn-outline-primary fh-split-caret" [disabled]="!!running() || busy()" aria-label="Other recompute scopes"
            (click)="toggle()">▾</button>
  </div>
  @if (menu(); as pos) {
    <div class="fh-menu" role="menu" [style.top.px]="pos.top" [style.left.px]="pos.left">
      @for (s of scopes; track s.scope) {
        <button type="button" class="fh-menu-item" role="menuitem" (click)="ask(s.scope)">
          <b>{{ s.label }}</b>@if (s.scope === 'new') { <span class="fh-chip fh-tone-violet ms-1">default</span> }
          <small>{{ s.hint }}</small>
        </button>
      }
    </div>
  }
  @if (confirm(); as c) {
    <div class="fh-menu fh-recompute-confirm" role="dialog" aria-label="Confirm recompute" [style.top.px]="c.pos.top" [style.left.px]="c.pos.left">
      <div class="fh-menu-head">{{ label(c.plan.scope) }}</div>
      <ul class="small mb-2 ps-3">@for (line of lines(c.plan); track line) { <li>{{ line }}</li> }</ul>
      @if (!c.plan.listings) { <div class="small text-body-secondary mb-2">Nothing to recompute.</div> }
      <div class="d-flex gap-2 justify-content-end">
        <button type="button" class="btn btn-sm btn-outline-secondary" (click)="confirm.set(null)">Cancel</button>
        <button type="button" class="btn btn-sm btn-primary" [disabled]="!c.plan.listings" (click)="start(c.plan.scope)">Recompute</button>
      </div>
    </div>
  }
  @if (error()) {
    <div class="fh-inline-err"><span>{{ error() }}</span><button type="button" class="btn-close btn-close-sm" aria-label="Dismiss" (click)="error.set('')"></button></div>
  }`,
  host: { class: 'fh-launch' },
})
export class RecomputeButton {
  private api = inject(ApiService);
  private el = inject(ElementRef);
  /** The background recompute in progress (shown on the button), or null. */
  readonly running = input<RecomputeStatus | null>(null);
  readonly started = output<RecomputeStatus>();
  protected scopes = SCOPES;
  protected busy = signal(false);
  protected error = signal('');
  protected menu = signal<{ top: number; left: number } | null>(null);
  protected confirm = signal<{ plan: RecomputePlan; pos: { top: number; left: number } } | null>(null);
  protected lines = planLines;
  protected label = (s: RecomputeScope) => SCOPES.find((x) => x.scope === s)!.label;

  constructor() {
    const close = () => this.menu.set(null);
    window.addEventListener('resize', close);
    inject(DestroyRef).onDestroy(() => window.removeEventListener('resize', close));
  }

  private pos(): { top: number; left: number } {
    const r = (this.el.nativeElement as HTMLElement).querySelector('.fh-split')!.getBoundingClientRect();
    return { top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 270 - 8)) };
  }

  toggle(): void { this.confirm.set(null); this.menu.set(this.menu() ? null : this.pos()); }

  /** Dry run, then the confirmation with its counts. */
  ask(scope: RecomputeScope): void {
    this.menu.set(null);
    this.error.set('');
    this.busy.set(true);
    this.api.recomputePlan(scope).subscribe({
      next: (plan) => { this.busy.set(false); this.confirm.set({ plan, pos: this.pos() }); },
      error: (e) => { this.busy.set(false); this.error.set(apiError(e)); },
    });
  }

  start(scope: RecomputeScope): void {
    this.confirm.set(null);
    this.api.recomputeAll(scope).subscribe({ next: (st) => this.started.emit(st), error: (e) => this.error.set(apiError(e)) });
  }

  progress(st: RecomputeStatus): string {
    const of = st.total ? ` ${st.done}/${st.total}` : '';
    return st.phase === 'geocoding' ? `Locating homes${of}` : st.phase === 'analysing' ? `Transport & services${of}`
      : st.phase === 'scoring' ? `Scoring${of}` : 'Starting…';
  }
}
