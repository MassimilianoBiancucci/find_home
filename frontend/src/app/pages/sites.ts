import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AgentRun, RunsTimeline, Site } from '../models';
import { ApiService, apiError } from '../services/api.service';
import { SitesStore } from '../services/sites.store';
import { UpdateAllButton } from '../components/update-all';
import { LiveRun, SiteCard } from './site-card';

/** Where a site belongs on the page: scannable now, still to onboard, or origin-only / disabled (collapsed). */
export function siteGroup(s: Site): 'ready' | 'pending' | 'other' {
  if (s.role === 'origin' || s.status === 'disabled') return 'other';
  return s.scan?.script?.enabled || s.scan?.browser?.enabled ? 'ready' : 'pending';
}

/** Runs in progress per site, from the Runs timeline. */
export function liveBySite(t: RunsTimeline): Map<string, LiveRun> {
  const out = new Map<string, LiveRun>();
  const live = (s: string) => s === 'running' || s === 'waiting';
  const agent = (a: AgentRun) => ({ id: a.id, type: 'agent' as const, status: a.status,
    label: a.status === 'waiting' ? 'waiting in VS Code' : 'agent running' });
  for (const a of t.agent_runs) {
    if (a.liveness === 'gone') continue;               // the watchdog found no live session: it does not block the site
    if (a.site_slug && live(a.status)) out.set(a.site_slug, agent(a));
    for (const s of a.scan_runs ?? []) if (live(s.status) && !out.has(s.site_slug)) out.set(s.site_slug, agent(a));
  }
  for (const s of t.scan_runs) if (live(s.status) && !out.has(s.site_slug))
    out.set(s.site_slug, { id: s.id, type: 'scan', status: s.status, label: 'scanning' });
  return out;
}

/** The site registry as cards: what can scan each site, why not, its listings, its last scan and the actions. */
@Component({
  selector: 'fh-sites',
  imports: [RouterLink, SiteCard, UpdateAllButton],
  template: `
  <div class="fh-page-head">
    <h1>Sites</h1>
    <fh-update-all (changed)="changed()" />
    <a class="btn btn-sm btn-outline-secondary" routerLink="/runs">Runs →</a>
    <a class="small" routerLink="/help/update">How an update works</a>
    <span class="small text-body-secondary">Registry rules in <code>sites/README.md</code> · each site's update: Show pipeline on its card.</span>
  </div>
  @if (error()) { <div class="alert alert-danger py-1 small" style="white-space:pre-wrap">{{ error() }}</div> }

  @if (ready().length) {
    <div class="fh-section-head">Scannable · {{ ready().length }}</div>
    <div class="fh-grid">
      @for (s of ready(); track s.slug) { <fh-site-card [site]="s" [live]="live().get(s.slug) ?? null" (launched)="changed()" /> }
    </div>
  }
  @if (pending().length) {
    <div class="fh-section-head">To onboard or repair · {{ pending().length }}</div>
    <div class="fh-grid">
      @for (s of pending(); track s.slug) { <fh-site-card [site]="s" [live]="live().get(s.slug) ?? null" (launched)="changed()" /> }
    </div>
  }
  @if (other().length) {
    <div class="fh-section-head">
      <button class="btn btn-sm btn-link p-0 text-decoration-none" (click)="showOther.set(!showOther())">
        {{ showOther() ? '▾' : '▸' }} Origin-only &amp; disabled · {{ other().length }}</button>
    </div>
    @if (showOther()) {
      <div class="fh-grid">
        @for (s of other(); track s.slug) { <fh-site-card [site]="s" [via]="store.aggregatorOf(s.slug)" (launched)="changed()" /> }
      </div>
    }
  }
  @if (!loading() && !store.sites().length) { <div class="fh-empty">No sites in the registry (sites/*/site.yaml).</div> }
  `,
})
export class SitesPage implements OnInit {
  private api = inject(ApiService);
  protected store = inject(SitesStore);
  protected error = signal('');
  protected loading = signal(true);
  protected showOther = signal(false);
  protected live = signal(new Map<string, LiveRun>());
  protected ready = computed(() => this.store.sites().filter((s) => siteGroup(s) === 'ready'));
  protected pending = computed(() => this.store.sites().filter((s) => siteGroup(s) === 'pending'));
  protected other = computed(() => this.store.sites().filter((s) => siteGroup(s) === 'other'));
  /** Some site's update is running (its card shows the running step). */
  protected updating = computed(() => this.store.sites().some((s) => s.last_pipeline?.status === 'running'));
  private timer?: ReturnType<typeof setTimeout>;

  constructor() { inject(DestroyRef).onDestroy(() => clearTimeout(this.timer)); }
  ngOnInit(): void { this.load(); this.poll(); }

  load(): void {
    this.api.sites().subscribe({
      next: (r) => { this.store.set(r.items); this.loading.set(false); this.error.set(''); },
      error: (e) => { this.error.set(apiError(e)); this.loading.set(false); },
    });
  }

  /** Live run chips and updates: poll every 5 s only while something runs (or waits for you in VS Code). */
  poll(): void {
    clearTimeout(this.timer);
    this.api.runs({ limit: 20 }).subscribe({
      next: (t) => {
        const had = this.live().size;
        const live = liveBySite(t);
        this.live.set(live);
        const updating = (t.pipelines ?? []).some((p) => p.status === 'running') || this.updating();
        if ((had && live.size < had) || updating) this.load();   // a run ended or an update moves: fresh cards
        if (live.size || updating) this.timer = setTimeout(() => this.poll(), 5000);
      },
      error: () => {},
    });
  }

  changed(): void { this.load(); setTimeout(() => this.poll(), 800); }

}
