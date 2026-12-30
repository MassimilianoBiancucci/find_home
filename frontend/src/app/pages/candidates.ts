import { Component, DestroyRef, HostListener, OnDestroy, OnInit, TemplateRef, afterNextRender, computed, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { DatePipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { fmtKr, fmtNum, fmtScore, petClass, scoreColor } from '../format';
import { PetBadge } from '../components/pet-badge';
import { AdStatusBadge } from '../components/ad-status-badge';
import { IssueTip } from '../components/issue-tip';
import { FeedbackTip } from '../components/feedback-tip';
import { StatusMenu } from '../components/status-menu';
import { StaleTip } from '../components/stale-tip';
import { ContractCell } from '../components/contract-cell';
import { StatusBadge } from '../components/status-badge';
import { StatusFilter } from '../components/status-filter';
import { RecomputeButton } from '../components/recompute-button';
import { CandidateBoard } from './candidate-board';
import { ListingCard } from '../components/listing-card';
import { issuesOf } from '../issues';
import { ScoreTip } from '../components/score-tip';
import { SiteLogo } from '../components/site-logo';
import { ValueScaleStore, valueOf } from '../value-scale';
import { indexColour } from '../house/house-bubbles';
import { Listing, RecomputeStatus } from '../models';
import { ApiService, apiError } from '../services/api.service';
import { CandidateOrderStore } from '../services/candidate-order.store';
import { LayoutService } from '../services/layout.service';
import { CandidateFilters, CandidateFiltersStore, SortKey, applyAll, sortRows } from './candidate-filters';
import { CandidateSearch, searchRows } from './candidate-search';
import { CandidateColumns, ColumnsStore, lastCheck } from './candidate-columns';
import { AD_STATUS_LABEL } from '../components/ad-status-badge';
import { SitesStore } from '../services/sites.store';
import { TagsStore } from '../services/tags.store';
import { queueColour, queueOf, queueText, queueTitle } from '../queue';

type Picker = { mode: 'like' | 'dislike'; tags: Set<string>; note: string } | null;

/**
 * Fast triage table. Keys: j/k move · Enter open · s shortlist · r reject (tag picker) · l like (tag picker)
 * · a archive · w write to the landlord (Chat) · / search. Changes are posted immediately.
 */
@Component({
  selector: 'fh-candidates',
  imports: [FormsModule, RouterLink, CandidateFilters, ScoreTip, FeedbackTip, StatusMenu, DecimalPipe, DatePipe, PetBadge, SiteLogo, NgTemplateOutlet, AdStatusBadge, IssueTip, StaleTip, ContractCell, CandidateColumns, ListingCard, StatusBadge, StatusFilter, CandidateBoard, RecomputeButton, CandidateSearch],
  template: `
  <div class="fh-page-head">
    <h1>Candidates</h1>
    <div class="fh-view-switch" role="group" aria-label="View">
      <button type="button" [class.on]="view() === 'table'" [attr.aria-pressed]="view() === 'table'" (click)="setView('table')" title="The list, one row per home">▤ Table</button>
      <button type="button" [class.on]="view() === 'board'" [attr.aria-pressed]="view() === 'board'" (click)="setView('board')"
        title="A board: one column per status, drag a home to change its status (homes that pass your hard filters)">▥ Board</button>
    </div>
    <fh-status-filter [statuses]="tags.statuses()" [terminal]="terminal()" [counts]="statusCounts()"
      [selected]="fs.statuses()" (selectedChange)="fs.setStatuses($event)" />
    <button type="button" class="fh-rej-toggle" [class.on]="fs.hideRejected()" [attr.aria-pressed]="fs.hideRejected()" (click)="toggleRejected()"
      [title]="fs.hideRejected() ? 'Rejected homes are hidden: click to show them' : 'Rejected homes are shown: click to hide them'">
      <span class="fh-rej-dot"></span>{{ fs.hideRejected() ? 'Rejected hidden' : 'Hide rejected' }}</button>
    @if (fs.hideRejected()) {
      <button type="button" class="fh-rej-toggle fh-movein-toggle" [class.on]="!fs.moveInMisses()" [attr.aria-pressed]="fs.moveInMisses()" (click)="toggleMoveIn()"
        [title]="fs.moveInMisses() ? 'Homes rejected only by your move-in window (too early beyond the slack, or after move_in_to) are shown, their date in red: click to hide them' : 'Show the homes rejected only by your move-in window (config/profile.yaml move_in_from, slack and move_in_to)'">
        <span class="fh-rej-dot"></span>{{ fs.moveInMisses() ? 'Move-in misses shown' : 'Show move-in misses' }}</button>
    }
    <button type="button" class="fh-rej-toggle fh-closed-toggle" [class.on]="fs.hideClosed()" [attr.aria-pressed]="fs.hideClosed()" (click)="toggleClosed()"
      [title]="fs.hideClosed() ? 'Homes whose ad is closed on every site (applications over, let, removed, gone) are hidden: click to show them' : 'Closed ads are shown: click to hide them'">
      <span class="fh-rej-dot"></span>{{ fs.hideClosed() ? 'Closed hidden' : 'Hide closed' }}</button>
    <fh-recompute-button [running]="recomputing()" (started)="follow($event)" />
  </div>
  <fh-candidate-search [pool]="pool()" [shown]="view() === 'board' ? boardRows().length : rows().length" (openHome)="router.navigate(['/candidates', $event])" />
  @if (scope().length) {
    <div class="d-flex flex-wrap gap-2 mb-2">
      @for (c of scope(); track c.key) {
        <span class="fh-filter-on">
          @if (c.slug) { <fh-site-logo [slug]="c.slug" /> }{{ c.label }}
          <button type="button" (click)="clearScope(c.key)" [attr.aria-label]="'Remove filter ' + c.label" title="Remove this filter">✕</button></span>
      }
    </div>
  }
  @if (message()) { <div class="alert alert-info py-1 small">{{ message() }}</div> }
  @if (error()) { <div class="alert alert-danger py-1 small" style="white-space:pre-wrap">{{ error() }}</div> }

  @if (picker(); as p) {
    <div class="card mb-2"><div class="card-body py-2">
      <div class="small mb-1">{{ p.mode === 'like' ? 'Why do you like' : 'Why reject' }} {{ selected()?.short_id }}? (Enter to save, Esc to cancel)</div>
      @for (t of (p.mode === 'like' ? tags.positive() : tags.negative()); track t.key) {
        <button class="btn btn-sm me-1 mb-1" [class.btn-primary]="p.tags.has(t.key)" [class.btn-outline-secondary]="!p.tags.has(t.key)"
                (click)="toggleTag(t.key)">{{ t.label }}</button>
      }
      <input class="form-control form-control-sm mt-1" placeholder="note (optional)" [(ngModel)]="p.note" (keyup.enter)="savePicker()" />
    </div></div>
  }

  <ng-template #filtersTpl><fh-candidate-filters [count]="rows().length" /></ng-template>
  <ng-template #columnsTpl><fh-candidate-columns /></ng-template>
  @if (!all().length && !loading()) {
    <div class="fh-empty">No listings yet. Ingest the sample with
      <code>scripts/findhome ingest listings -f backend/tests/fixtures/listings_sample.json</code>, or run a scan from Sites.</div>
  } @else if (view() === 'board') {
    <fh-candidate-board [rows]="boardRows()" [statuses]="tags.statuses()" [terminal]="terminal()" [visible]="fs.statuses()"
      (move)="setStatus($event.row, $event.status)" (open)="open($event)" />
    <div class="small text-body-secondary mt-1">The homes that pass your hard filters, {{ boardRows().length }} with the current filters.
      Drag a card to another column to change its status; double-click it to open the home. The end statuses are folded at the right.</div>
  } @else {
    <ng-template #pager>
      <div class="fh-pager">
        <button type="button" class="fh-btn-nav" [disabled]="page() === 0" (click)="goPage(page() - 1)"
                aria-label="Previous page"><span class="fh-nav-arrow" aria-hidden="true">‹</span>Prev</button>
        <span class="fh-pager-mid">
          Page <b>{{ page() + 1 }}</b> / {{ pages() }} · {{ rows().length }} homes ·
          <select class="form-select form-select-sm d-inline-block w-auto" [ngModel]="pageSize()" (ngModelChange)="setPageSize(+$event)"
                  aria-label="Homes per page">
            @for (n of pageSizes; track n) { <option [value]="n">{{ n }}</option> }
          </select> per page
        </span>
        <button type="button" class="fh-btn-nav next" [disabled]="page() >= pages() - 1" (click)="goPage(page() + 1)"
                aria-label="Next page">Next<span class="fh-nav-arrow" aria-hidden="true">›</span></button>
      </div>
    </ng-template>
    <ng-container [ngTemplateOutlet]="pager" />
    @if (!rows().length) {
      <div class="fh-empty">@if (fs.search().trim()) { No home in the list matches “{{ fs.search().trim() }}”. <a href="" (click)="$event.preventDefault(); fs.search.set(''); fs.searchAds.set(false)">Clear the search</a> · }
        @else { No home matches the filters. }
        <a href="" (click)="$event.preventDefault(); fs.clear()">Reset the filters</a></div>
    }
    <ng-template #th let-key let-label="label" let-tip="tip" let-cls="cls">
      <th [class]="cls" [attr.aria-sort]="fs.sort().key === key ? (fs.sort().dir === 1 ? 'ascending' : 'descending') : null">
        <button type="button" class="fh-sort" [class.on]="fs.sort().key === key" [title]="tip || ('Sort by ' + label)" (click)="sortBy(key)">{{ label }}@if (fs.sort().key === key) { <i>{{ fs.sort().dir === 1 ? '▲' : '▼' }}</i> }</button>
      </th>
    </ng-template>
    <div class="table-responsive fh-sticky-head">
    <table class="table table-sm table-hover align-middle">
      <thead><tr><th>Id</th>
        @for (c of cols.defs(); track c.key) { <ng-container *ngTemplateOutlet="th; context: { $implicit: c.key, label: c.label, tip: c.tip, cls: c.cls }" /> }
        <th class="fh-stale-col" title="A clock: the ad's status was not confirmed recently, it may have closed"></th>
      </tr></thead>
      <tbody>
        @for (r of pageRows(); track r.short_id; let j = $index) {
          @let i = page() * pageSize() + j;
          <tr [style.background]="i === cursor() ? 'var(--fh-sel)' : null" (click)="cursor.set(i)" (dblclick)="open(r)">
            <td class="text-nowrap"><a class="fh-id-badge" [routerLink]="['/candidates', r.short_id]"
              (mouseenter)="hoverIn(r, $event)" (mouseleave)="hoverOut()" (focus)="hoverIn(r, $event)" (blur)="hoverOut()">{{ r.short_id }}</a>
              @if (r.ad_open === false) { <fh-ad-status class="ms-1" [status]="r.ad_sources?.[0]?.status" [site]="r.ad_sources?.[0]?.site" [checkedAt]="r.ad_sources?.[0]?.checked_at" /> }</td>
            @let ro = values.rate(r, 'rooms_rok'); @let rs = values.rate(r, 'size_m2');
            @let rr = values.rate(r, 'rent_sek'); @let rm = values.rate(r, 'rent_per_m2'); @let mv = values.moveIn(r);
            @for (c of cols.defs(); track c.key) {
              @switch (c.key) {
                @case ('score') { <td>
                  <fh-score-tip [total]="r.score" [breakdown]="r.breakdown" [rejected]="r.rejected_by" />
                  @if (r.score_stale) { <span class="text-body-secondary small" title="no score for the current config"> ·stale</span> }
                </td> }
                @case ('transport') { <td class="fh-idx" [style.color]="idx(r.house_transport)" [title]="houseTitle(r, 'transport')">{{ int(r.house_transport) }}@if (r.house_estimated) { <i class="fh-est-dot inline"></i> }</td> }
                @case ('services') { <td class="fh-idx" [style.color]="idx(r.house_services)" [title]="houseTitle(r, 'services')">{{ int(r.house_services) }}</td> }
                @case ('status') { <td><span class="fh-st-ctx" (contextmenu)="openStatusMenu($event, r)"
                  title="Right-click to change the status"><fh-status-badge [status]="r.status" [soft]="true" /></span></td> }
                @case ('area') { <td>@if (r.origin_site) { <fh-site-logo class="me-1" [slug]="r.origin_site" [title]="originTip(r)" /> }{{ r.area }} <span class="text-body-secondary small">{{ r.address_raw }}</span></td> }
                @case ('move_in') { <td class="text-nowrap" [style.color]="mv?.colour" [title]="mv?.title ?? (r.move_in_now ? 'Available now' : r.available_from ? '' : 'The ad gives no move-in date')">
                  {{ r.move_in_now ? 'Now' : r.available_from ? (r.available_from | date: 'd MMM y') : '–' }}</td> }
                @case ('feedback') { <td class="text-center"><fh-feedback-tip [last]="r.feedback_last ?? null" [guess]="r.feedback_guess ?? null" [auto]="r.feedback_auto_tags ?? []" /></td> }
                @case ('issues') { <td class="text-center">@if (r.issue_codes?.length) { <fh-issue-tip [issues]="issuesOf(r)" /> }</td> }
                @case ('rooms') { <td [style.color]="ro?.colour" [title]="ro?.title ?? ''">{{ num(r.rooms_rok) }}{{ r.has_sovalkov ? '+alkov' : '' }}</td> }
                @case ('size') { <td [style.color]="rs?.colour" [title]="rs?.title ?? ''">{{ num(r.size_m2) }}</td> }
                @case ('rent') { <td class="text-nowrap" [style.color]="rr?.colour" [title]="rr?.title ?? ''">{{ kr(r.rent_sek) }}</td> }
                @case ('per_m2') { <td [style.color]="rm?.colour" [title]="rm?.title ?? ''" class="small">{{ perM2(r) == null ? '' : (perM2(r)! | number: '1.0-0') }}</td> }
                @case ('pets') { <td><fh-pet-badge [status]="r.pet_status" [source]="r.pet_source" [evidence]="r.pet_evidence" /></td> }
                @case ('contract') { <td class="small"><fh-contract-cell [listing]="r" /></td> }
                @case ('ad_status') { <td class="text-nowrap">@for (a of r.ad_sources ?? []; track a.site) { <fh-ad-status class="me-1" [status]="a.status" [site]="sites.name(a.site)" [checkedAt]="a.checked_at" /> }</td> }
                @case ('found_on') { <td class="text-nowrap">@for (s of r.found_on ?? []; track s) { <fh-site-logo class="me-1" [slug]="s" [title]="sites.name(s)" /> }</td> }
                @case ('photos') { <td class="text-center small" [class.text-body-secondary]="!r.photo_urls?.length">{{ r.photo_urls?.length || '–' }}</td> }
                @default {
                  @let x = extra(c.key, r);
                  <td [class]="c.cls + ' small text-nowrap'" [style.color]="x.colour" [title]="x.title">{{ x.text }}</td>
                }
              }
            }
            <td class="fh-stale-col">@if (r.ad_stale) { <fh-stale-tip [listing]="r" [staleDays]="staleDays()" /> }</td>
          </tr>
        }
      </tbody>
    </table>
    </div>
    <ng-container [ngTemplateOutlet]="pager" />
    @if (values.scale(); as sc) {
      <div class="small text-body-secondary">Move in is coloured against your move-in window in config/profile.yaml: green inside, amber before, red after.
        Rooms, m², rent and kr/m² are coloured against the {{ sc.n }} listings still in the running
        (scored, not rejected) and your targets in config/profile.yaml: green good, amber middling, red poor or past your limit. Hover a value for why.</div>
    }
  }
  @if (statusMenu(); as m) {
    <fh-status-menu [statuses]="tags.statuses()" [status]="m.row.status" [title]="m.row.short_id" [x]="m.x" [y]="m.y"
      (picked)="setStatus(m.row, $event)" (closed)="statusMenu.set(null)" />
  }
  <!-- one hover card, reused: its minimap stays alive between rows -->
  <div class="fh-ltip" [class.off]="!tip()" [style.top.px]="tip()?.top ?? -1000" [style.left.px]="tip()?.left ?? -1000">
    <fh-listing-card [listing]="tip()?.row" />
  </div>
  `,
})
export class CandidatesPage implements OnInit, OnDestroy {
  private api = inject(ApiService);
  protected router = inject(Router);
  private route = inject(ActivatedRoute);
  protected sites = inject(SitesStore);
  protected tags = inject(TagsStore);
  private order = inject(CandidateOrderStore);
  /** Scope from the link that opened the page (?origin= / ?site= / ?scan_run=), shown as removable chips. */
  protected origin = signal('');
  protected site = signal('');
  protected scanRun = signal('');
  protected scope = computed(() => [
    ...(this.origin() ? [{ key: 'origin', slug: this.origin(), label: `First published on ${this.sites.name(this.origin())}` }] : []),
    ...(this.site() ? [{ key: 'site', slug: this.site(), label: `Found on ${this.sites.name(this.site())}` }] : []),
    ...(this.scanRun() ? [{ key: 'scan_run', slug: '', label: `From scan run ${this.scanRun().slice(0, 8)}` }] : []),
  ]);
  protected cursor = signal(0);
  protected loading = signal(false);
  protected error = signal('');
  protected message = signal('');
  protected picker = signal<Picker>(null);
  /** The status menu of a row, opened by a right click on its status badge, at the pointer. */
  protected statusMenu = signal<{ row: Listing; x: number; y: number } | null>(null);
  protected selected = computed(() => this.rows()[this.cursor()]);
  /** The homes from the server (scope and "hide rejected" applied); `rows` adds the ranges, the sort and the search. */
  protected all = signal<Listing[]>([]);
  protected fs = inject(CandidateFiltersStore);
  /** The homes after the ranges, chips and sort, every status. */
  private sorted = computed(() => sortRows(applyAll(this.all(), this.fs.filters(), this.fs.cats(), this.fs.excl()), this.fs.sort()));
  private inStatus(rows: Listing[]): Listing[] { const st = this.fs.statuses(); return st.length ? rows.filter((r) => st.includes(r.status)) : rows; }
  /** `sorted` cut to the search bar's text: in the browser, so the list follows every character. */
  private found = computed(() => searchRows(this.sorted(), this.fs.search(), this.fs.searchAds()));
  /** What the search bar suggests from: the list as it would be without the search. */
  protected pool = computed(() => (this.view() === 'board' ? this.sorted().filter((r) => !r.rejected_by?.length) : this.inStatus(this.sorted())));
  /** The table's rows: `found` with the status filter (empty: every status). */
  protected rows = computed(() => this.inStatus(this.found()));
  /** The board's cards: the homes that pass your hard filters (its columns follow the status filter). */
  protected boardRows = computed(() => this.found().filter((r) => !r.rejected_by?.length));
  /** How many homes have each status (with the other filters), for the status filter. */
  protected statusCounts = computed(() => {
    const out: Record<string, number> = {};
    for (const r of (this.view() === 'board' ? this.boardRows() : this.found())) out[r.status] = (out[r.status] ?? 0) + 1;
    return out;
  });
  protected terminal = computed(() => this.tags.config()?.terminal_statuses ?? ['rejected', 'archived']);
  /** Table or board, kept in this browser. */
  protected view = signal<'table' | 'board'>(readView());
  protected setView(v: 'table' | 'board'): void {
    this.view.set(v);
    try { localStorage.setItem('fh.candidates.view', v); } catch { /* storage unavailable */ }
  }
  private layout = inject(LayoutService);
  private filtersTpl = viewChild.required<TemplateRef<unknown>>('filtersTpl');
  private columnsTpl = viewChild.required<TemplateRef<unknown>>('columnsTpl');
  /** Pages: the cursor decides the page, so j / k and the selection move across pages too. */
  protected pageSizes = [25, 50, 100, 200];
  protected pageSize = signal(readPageSize());
  protected pages = computed(() => Math.max(1, Math.ceil(this.rows().length / this.pageSize())));
  protected page = computed(() => Math.min(Math.floor(this.cursor() / this.pageSize()), this.pages() - 1));
  protected pageRows = computed(() => this.rows().slice(this.page() * this.pageSize(), (this.page() + 1) * this.pageSize()));
  protected recomputing = signal<RecomputeStatus | null>(null);
  private poll?: ReturnType<typeof setInterval>;
  protected values = inject(ValueScaleStore);
  /** The row under the mouse and where its hover card goes (shown after a short pause). */
  protected tip = signal<{ row: Listing; top: number; left: number } | null>(null);
  private tipTimer: ReturnType<typeof setTimeout> | null = null;
  protected perM2 = (l: Listing) => valueOf(l, 'rent_per_m2');
  protected idx = indexColour;
  protected int = (v: number | null | undefined) => (v == null ? '' : Math.round(v));
  protected houseTitle(l: Listing, k: 'transport' | 'services'): string {
    if (k === 'transport' && l.house_transport != null) return `Transport score of this home, 0-100: access from its exact address + the minutes to your points`
      + (l.house_estimated ? ' · estimate: some minutes come from the Connectivity matrix (compute the transit routes to your points to make them exact)' : ' (ResRobot trips)');
    if (l[k === 'transport' ? 'house_transport' : 'house_services'] != null) return `Services score of this home, 0-100, measured from its exact address (open it for the details)`;
    return l.zone_id ? 'Not measured yet: press Recompute new (or open the listing)' : 'Outside the analysed zones: not measured';
  }
  protected kr = fmtKr; protected num = fmtNum; protected score = fmtScore; protected pet = petClass; protected color = scoreColor;

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => this.layout.register(destroy, [{ id: 'candidate-filters', title: 'Filters', tpl: this.filtersTpl() },
      { id: 'candidate-columns', title: 'Columns', tpl: this.columnsTpl() }]));
    // the order you see is the order the listing page steps through; a new filter or sort starts at the top
    effect(() => { const ids = this.rows().map((l) => l.short_id); untracked(() => this.order.set(ids)); });
    // the Filters charts describe the searched homes
    effect(() => { const base = searchRows(this.all(), this.fs.search(), this.fs.searchAds()); untracked(() => this.fs.base.set(base)); });
    effect(() => { this.fs.filters(); this.fs.cats(); this.fs.excl(); this.fs.sort(); this.fs.search(); this.fs.searchAds(); untracked(() => this.cursor.set(0)); });
  }
  protected sortBy(key: SortKey): void { this.fs.sortBy(key); }
  protected toggleRejected(): void { this.fs.toggle('hideRejected'); this.load(true); }
  protected issuesOf = issuesOf;
  /** The shown columns, their order and your views (candidate-columns.ts; saved in the app database). */
  protected cols = inject(ColumnsStore);
  /** Text, colour and tooltip of a column added from the Columns bubble (the default columns have their own cells). */
  protected extra(key: string, r: Listing): { text: string; title: string; colour: string | null } {
    const a = (r.attributes ?? {}) as Record<string, any>, t = a['contract_terms'] ?? {};   // eslint-disable-line @typescript-eslint/no-explicit-any
    const yn = (v: boolean | null | undefined) => (v == null ? '–' : v ? '✓' : '✕');
    const day = (v: string | null | undefined) => (v ? new Date(v).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: '2-digit' }) : '–');
    const mo = (n: number | null | undefined) => (n == null ? '–' : `${n} mo`);
    const out = (text: string, title = '', colour: string | null = null) => ({ text, title, colour });
    if (key.startsWith('part_')) {
      const g = key.slice(5), p = r.breakdown?.[g];
      return p?.score == null ? out('–', p?.why ?? 'no data for this part')
        : out(String(Math.round(p.score * 100)), `${p.why} · weight ${p.weight}`, scoreColor(p.score));
    }
    switch (key) {
      case 'floor': return out(r.floor == null ? '–' : String(r.floor));
      case 'queue': { const q = queueOf(r); return out(queueText(q), queueTitle(q), queueColour(q)); }
      case 'lift': return out(yn(r.has_elevator));
      case 'balcony': return out(yn(r.has_balcony));
      case 'build_year': return out(r.build_year == null ? '–' : String(r.build_year));
      case 'furnished': return out(yn(r.furnished), a['furnishing_raw'] ?? '');
      case 'sovalkov': return out(yn(r.has_sovalkov));
      case 'contract_start': return out(day(r.contract_start));
      case 'contract_end': return out(r.contract_end ? day(r.contract_end) : a['open_ended'] ? 'open-ended' : '–');
      case 'guaranteed': return out(mo(t['guaranteed_months']), t['guaranteed_raw'] ?? '');
      case 'notice': return out(mo(t['notice_months']), t['notice_raw'] ?? '');
      case 'short_term': return out(t['short_term'] ? 'short-term' : '–');
      case 'apply_by': {
        const d = a['apply_by'] as string | undefined, past = !!d && d.slice(0, 10) < new Date().toISOString().slice(0, 10);
        return out(day(d), past ? 'the deadline has passed' : '', past ? 'var(--fh-bad)' : null);
      }
      case 'move_in_raw': return out(a['move_in_raw'] ?? '–');
      case 'deposit': return out(r.deposit_sek == null ? '–' : this.kr(r.deposit_sek));
      case 'ad_checked': return out(day(r.ad_checked_at), r.ad_checked_at ? new Date(r.ad_checked_at).toLocaleString('sv-SE') : 'never confirmed');
      case 'status_check': {
        const c = lastCheck(r);
        if (!c) return out('never', 'The ad status was never checked: the next scan or status job will');
        const how = (s: NonNullable<Listing['ad_sources']>[number]) => s.check === 'status_check.js' ? 'status job'
          : s.check === 'detail_extract.js' ? 'details job' : s.rule?.startsWith('listed') || s.rule?.includes('feed') || s.rule?.includes('search') ? 'scan' : 'check';
        const title = (r.ad_sources ?? []).map((s) => `${this.sites.name(s.site)}: ${AD_STATUS_LABEL[s.status] ?? s.status}`
          + (s.checked_at ? ` · ${new Date(s.checked_at).toLocaleString('sv-SE')} · ${how(s)}${s.rule ? ` (${s.rule})` : ''}` : ' · never checked')).join('\n');
        return out(`${day(c.checked_at)} · ${AD_STATUS_LABEL[c.status] ?? c.status}`, title, r.ad_stale ? 'var(--fh-mid)' : null);
      }
      case 'first_seen': return out(day(r.first_seen_at));
      case 'last_changed': return out(day(r.last_changed_at));
      case 'plan': return out(r.floorplan_urls?.length || (a['floorplans'] ?? []).length ? '✓' : '–');
      case 'zone': return out(r.zone_name ?? '–');
      default: return out('');
    }
  }
  protected toggleMoveIn(): void { this.fs.toggle('moveInMisses'); this.load(true); }
  protected toggleClosed(): void { this.fs.toggle('hideClosed'); this.load(true); }
  /** "Ad status last confirmed 9 days ago": why the row has a clock. */
  /** agent.yaml ad_status.stale_after_days, from the list response: how long a confirmed ad status is trusted. */
  protected staleDays = signal(7);

  ngOnInit(): void {
    this.api.recomputeStatus().subscribe({ next: (st) => { if (st.running) this.follow(st); }, error: () => {} });
    this.sites.load();
    this.values.load();
    this.cols.load();
    this.route.queryParamMap.subscribe((q) => {
      this.origin.set(q.get('origin') ?? '');
      this.site.set(q.get('site') ?? '');
      this.scanRun.set(q.get('scan_run') ?? '');
      this.load();
    });
  }
  protected clearScope(key: string): void { this.router.navigate([], { queryParams: { [key]: null }, queryParamsHandling: 'merge' }); }
  /** "HomeQ · found on Qasa": where the home was first published and the site we found it on. */
  protected originTip(l: Listing): string {
    const o = l.origin_site!;
    const found = (l.found_on ?? []).map((s) => this.sites.name(s));
    const via = found.length ? found.join(', ')
      : (this.sites.bySlug().get(o)?.role === 'origin' ? this.sites.aggregatorOf(o)?.name : null) ?? this.sites.name(o);
    return `${this.sites.name(o)} · found on ${via}`;
  }

  /** The home card, from the id badge only (hover or keyboard focus): other cells keep their own tooltips. */
  protected hoverIn(r: Listing, ev: Event): void {
    if (this.tipTimer) clearTimeout(this.tipTimer);
    const badge = ev.currentTarget as HTMLElement;
    const row = (badge.closest('tr') ?? badge).getBoundingClientRect();
    const x = ev instanceof MouseEvent && ev.clientX ? ev.clientX : badge.getBoundingClientRect().right;
    this.tipTimer = setTimeout(() => {
      const w = 380, h = 470, vw = window.innerWidth, vh = window.innerHeight;
      const left = x + 24 + w < vw ? x + 24 : Math.max(8, x - w - 24);
      const top = Math.max(8, Math.min(row.top - 40, vh - h - 8));
      this.tip.set({ row: r, top, left });
    }, 250);
  }

  protected hoverOut(): void {
    if (this.tipTimer) clearTimeout(this.tipTimer);
    this.tipTimer = null;
    this.tip.set(null);
  }

  /** The two score groups that add the most to the total. */
  protected topGroups(l: Listing): string[] {
    return Object.entries(l.breakdown ?? {}).filter(([, p]) => p.score != null)
      .sort(([, a], [, b]) => b.score! * b.weight - a.score! * a.weight).slice(0, 2)
      .map(([name, p]) => `${name} ${fmtScore(p.score)}`);
  }

  /** Reloads; `pulse` opens the Filters charts for a moment so they animate to the new homes. */
  load(pulse = false): void {
    this.loading.set(true);
    this.api.listings({ includeRejected: !this.fs.hideRejected(),
      closed: this.fs.hideClosed() ? 'exclude' : 'include', moveInMisses: this.fs.hideRejected() && this.fs.moveInMisses(),
      origin: this.origin() || undefined, site: this.site() || undefined, scanRun: this.scanRun() || undefined }).subscribe({
      next: (res) => {
        this.all.set(res.items); if (res.stale_after_days) this.staleDays.set(res.stale_after_days); this.cursor.set(0); this.loading.set(false); this.error.set('');
        if (pulse) this.fs.flash();
      },
      error: (e) => { this.error.set(apiError(e)); this.loading.set(false); },
    });
  }

  goPage(p: number): void {
    const n = Math.min(Math.max(p, 0), this.pages() - 1);
    this.cursor.set(Math.min(n * this.pageSize(), Math.max(this.rows().length - 1, 0)));
    document.querySelector<HTMLElement>('.fh-page-head')?.scrollIntoView?.({ block: 'start' });   // the bottom pager leaves you at the top
  }
  setPageSize(n: number): void {
    const first = this.page() * this.pageSize();
    this.pageSize.set(n);
    try { localStorage.setItem('fh.candidates.pageSize', String(n)); } catch { /* per page only */ }
    this.cursor.set(Math.min(first, Math.max(this.rows().length - 1, 0)));
  }

  /** Follow a background recompute (started by the Recompute button, or found running when the page opens). */
  follow(st: RecomputeStatus): void {
    this.recomputing.set(st);
    clearInterval(this.poll);
    this.poll = setInterval(() => this.api.recomputeStatus().subscribe({
      next: (s) => {
        if (s.running) { this.recomputing.set(s); return; }
        clearInterval(this.poll);
        this.recomputing.set(null);
        if (s.error) { this.error.set(`Recompute failed: ${s.error}`); return; }
        const r = s.result;
        if (r) this.message.set(`Scored ${r.scored} (${r.rejected} rejected by hard filters) · transport & services computed for `
          + `${r.analysed} homes${r.failed ? ` (${r.failed} outside the analysed zones or without data)` : ''}`
          + (r.geocoded ? ` · ${r.geocoded} located` : ''));
        this.load();
        this.values.load(true);
      },
      error: () => {},
    }), 1500);
  }
  ngOnDestroy(): void { clearInterval(this.poll); }

  open(r: Listing): void { this.router.navigate(['/candidates', r.short_id]); }

  toggleTag(key: string): void {
    const p = this.picker();
    if (!p) return;
    p.tags.has(key) ? p.tags.delete(key) : p.tags.add(key);
    this.picker.set({ ...p, tags: new Set(p.tags) });
  }

  savePicker(): void {
    const p = this.picker(); const r = this.selected();
    if (!p || !r) return;
    const tags = [...p.tags];
    this.api.feedback(r.short_id, p.mode, tags, p.note || undefined).subscribe({
      next: () => {
        if (p.mode === 'dislike') this.setStatus(r, 'rejected');
        else this.message.set(`${r.short_id}: liked ${tags.join(', ')}`);
        this.picker.set(null);
      },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  protected openStatusMenu(ev: MouseEvent, r: Listing): void {
    ev.preventDefault();
    this.statusMenu.set({ row: r, x: ev.clientX, y: ev.clientY });
  }
  protected setStatus(r: Listing, status: string): void {
    const prev = r.status;
    this.all.update((rows) => rows.map((x) => (x.short_id === r.short_id ? { ...x, status } : x)));
    this.api.setStatus(r.short_id, status).subscribe({
      next: () => this.message.set(`${r.short_id}: ${prev} → ${status}`),
      error: (e) => { this.error.set(apiError(e)); this.load(); },
    });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(ev: KeyboardEvent): void {
    const target = ev.target as HTMLElement;
    if (this.statusMenu()) return;               // the menu has the keys (↑ ↓, Esc)
    if (this.picker()) {
      if (ev.key === 'Escape') this.picker.set(null);
      else if (ev.key === 'Enter' && target.tagName !== 'INPUT') this.savePicker();
      return;
    }
    if (['INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)) return;
    const r = this.selected();
    switch (ev.key) {
      case 'j': this.cursor.update((c) => Math.min(c + 1, this.rows().length - 1)); break;
      case 'k': this.cursor.update((c) => Math.max(c - 1, 0)); break;
      case 'ArrowRight': this.goPage(this.page() + 1); break;
      case 'ArrowLeft': this.goPage(this.page() - 1); break;
      case 'Enter': if (r) this.open(r); break;
      case 's': if (r) this.setStatus(r, 'shortlisted'); break;
      case 'a': if (r) this.setStatus(r, 'archived'); break;
      case 'w': if (r) this.router.navigate(['/chat', r.short_id], { queryParams: { start: 'intro' } }); break;
      case 'l': if (r) this.picker.set({ mode: 'like', tags: new Set(), note: '' }); break;
      case 'r': if (r) this.picker.set({ mode: 'dislike', tags: new Set(), note: '' }); break;
      case '/': document.getElementById('fh-cand-search')?.focus(); ev.preventDefault(); break;
      default: return;
    }
  }
}

function readView(): 'table' | 'board' {
  try { return localStorage.getItem('fh.candidates.view') === 'board' ? 'board' : 'table'; } catch { return 'table'; }
}

function readPageSize(): number {
  try { const n = Number(localStorage.getItem('fh.candidates.pageSize')); return [25, 50, 100, 200].includes(n) ? n : 50; }
  catch { return 50; }
}
