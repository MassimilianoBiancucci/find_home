import { ChangeDetectionStrategy, Component, computed, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { fmtKr, fmtNum, fmtScore, scoreColor } from '../format';
import { Listing } from '../models';
import { PetBadge } from '../components/pet-badge';
import { SiteLogo } from '../components/site-logo';
import { StatusBadge, statusTone } from '../components/status-badge';

/** How many cards a column shows before "Show more" (a busy first column stays light). */
const PAGE = 40;

/**
 * Candidates as a board: one column per workflow status (tags.yaml, in order), each home a card. Drag a card to
 * another column to change its status (the same call as the list's keys; logged with its time). The end statuses
 * (rejected, archived, assigned elsewhere) are folded to narrow columns that still take a dropped card; click one to
 * unfold it. Only homes that pass your hard filters are on the board.
 */
@Component({
  selector: 'fh-candidate-board',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [DatePipe, RouterLink, PetBadge, SiteLogo, StatusBadge],
  template: `
  <div class="fh-board">
    @for (c of columns(); track c.status) {
      @let folded = c.terminal && !unfolded().has(c.status);
      <section class="fh-col" [class.folded]="folded" [class.over]="over() === c.status" [style.--tone]="tone(c.status)"
        (dragover)="dragOver($event, c.status)" (dragleave)="over.set(null)" (drop)="drop($event, c.status)"
        [attr.aria-label]="c.status + ', ' + c.rows.length + ' homes'">
        @if (folded) {
          <button type="button" class="fh-col-fold" (click)="unfold(c.status)" [title]="'Show the ' + c.rows.length + ' ' + c.status.replace('_', ' ') + ' homes (drop a card here to move it)'">
            <span class="fh-col-n">{{ c.rows.length }}</span><span class="fh-col-vlabel">{{ c.status.replace('_', ' ') }}</span></button>
        } @else {
          <header class="fh-col-head">
            <fh-status-badge [status]="c.status" />
            <span class="fh-col-count">{{ c.rows.length }}</span>
            @if (c.terminal) { <button type="button" class="fh-col-x" (click)="unfold(c.status)" title="Fold this column">‹</button> }
          </header>
          <div class="fh-col-body">
            @for (r of c.rows.slice(0, shown()[c.status] ?? page); track r.short_id) {
              <article class="fh-card" draggable="true" [class.dragging]="dragging() === r.short_id"
                (dragstart)="dragStart($event, r)" (dragend)="dragging.set(null); over.set(null)" (dblclick)="open.emit(r)">
                <div class="fh-card-top">
                  @if (r.photo_urls.length) { <img class="fh-card-photo" [src]="r.photo_urls[0]" alt="" loading="lazy" draggable="false" /> }
                  <div class="fh-card-main">
                    <div class="fh-card-ids">
                      <a class="fh-id-badge" [routerLink]="['/candidates', r.short_id]" draggable="false">{{ r.short_id }}</a>
                      @if (r.origin_site) { <fh-site-logo [slug]="r.origin_site" /> }
                      <span class="fh-card-score" [style.background]="color(r.score)">{{ score(r.score) }}</span>
                    </div>
                    <div class="fh-card-where" [title]="r.address_raw ?? ''">{{ r.area }}<span> · {{ r.address_raw }}</span></div>
                  </div>
                </div>
                <div class="fh-card-facts">
                  <b>{{ kr(r.rent_sek) }}</b><span>{{ num(r.size_m2, ' m²') }}</span><span>{{ num(r.rooms_rok) }} rok</span>
                  <span [title]="'Move in'">{{ r.available_from ? (r.available_from | date: 'd MMM') : 'move-in ?' }}</span>
                </div>
                <div class="fh-card-badges">
                  <fh-pet-badge [status]="r.pet_status" [source]="r.pet_source" [evidence]="r.pet_evidence" />
                  @if (r.contract_type) { <span class="fh-card-chip">{{ r.contract_type.replace('_', '-') }}@if (r.contract_end) {<i class="fh-card-end" title="Fixed term"></i>}</span> }
                  @if (r.issue_codes?.length) { <span class="fh-card-chip warn" [title]="r.issue_codes!.length + ' issues'">⚠ {{ r.issue_codes!.length }}</span> }
                  @if (r.ad_open === false) { <span class="fh-card-chip bad">ad closed</span> }
                </div>
              </article>
            }
            @if (c.rows.length > (shown()[c.status] ?? page)) {
              <button type="button" class="fh-col-more" (click)="more(c.status)">Show {{ c.rows.length - (shown()[c.status] ?? page) }} more</button>
            }
            @if (!c.rows.length) { <div class="fh-col-empty">Drop a home here</div> }
          </div>
        }
      </section>
    }
  </div>`,
  styles: [`
    .fh-board { display: flex; gap: 10px; align-items: stretch; overflow-x: auto; padding: 2px 2px 10px; min-height: 60vh; }
    .fh-col { flex: 0 0 272px; width: 272px; min-width: 0; display: flex; flex-direction: column; max-height: calc(100vh - 190px); border-radius: 14px;
      background: color-mix(in srgb, var(--tone) 6%, var(--bs-body-bg)); border: 1px solid color-mix(in srgb, var(--tone) 30%, var(--bs-border-color));
      border-top: 3px solid var(--tone); transition: box-shadow .15s, background .15s; }
    .fh-col.over { box-shadow: 0 0 0 3px color-mix(in srgb, var(--tone) 35%, transparent), 0 0 22px -6px var(--tone);
      background: color-mix(in srgb, var(--tone) 14%, var(--bs-body-bg)); }
    .fh-col.folded { flex-basis: 46px; width: 46px; }
    .fh-col-fold { flex: 1; display: flex; flex-direction: column; align-items: center; gap: 8px; padding: 10px 0; border: 0;
      background: transparent; color: var(--tone); font-weight: 700; }
    .fh-col-n { min-width: 26px; padding: 1px 6px; border-radius: 999px; color: #fff; background: var(--tone); font-size: .76rem; }
    .fh-col-vlabel { writing-mode: vertical-rl; transform: rotate(180deg); font-size: .8rem; letter-spacing: .04em; text-transform: capitalize; }
    .fh-col-head { display: flex; align-items: center; gap: 8px; padding: 9px 10px 7px; }
    .fh-col-count { font-size: .8rem; font-weight: 700; color: var(--bs-secondary-color); font-variant-numeric: tabular-nums; }
    .fh-col-x { margin-left: auto; border: 0; background: none; color: var(--bs-secondary-color); font-size: 1rem; line-height: 1; }
    .fh-col-body { flex: 1; overflow-y: auto; padding: 2px 8px 10px; display: flex; flex-direction: column; gap: 8px; }
    .fh-col-empty { padding: 18px 8px; text-align: center; font-size: .78rem; color: var(--bs-secondary-color);
      border: 1.5px dashed color-mix(in srgb, var(--tone) 45%, transparent); border-radius: 10px; }
    .fh-col-more { border: 1px dashed color-mix(in srgb, var(--tone) 55%, transparent); background: transparent; border-radius: 10px;
      padding: 5px; font-size: .78rem; font-weight: 600; color: var(--tone); }
    .fh-card { min-width: 0; padding: 8px 9px; border-radius: 11px; background: var(--bs-body-bg); cursor: grab; font-size: .78rem;
      border: 1px solid var(--bs-border-color); box-shadow: 0 2px 8px -4px rgba(0,0,0,.4); transition: transform .12s, box-shadow .15s, opacity .15s; }
    .fh-card:hover { transform: translateY(-1px); border-color: color-mix(in srgb, var(--tone) 55%, transparent);
      box-shadow: 0 6px 16px -8px var(--tone); }
    .fh-card.dragging { opacity: .45; }
    .fh-card-top { display: flex; gap: 8px; }
    .fh-card-photo { width: 52px; height: 52px; flex: none; object-fit: cover; border-radius: 8px; }
    .fh-card-main { min-width: 0; flex: 1; }
    .fh-card-ids { display: flex; align-items: center; gap: 6px; }
    .fh-card-ids .fh-id-badge { font-size: .72rem; padding: 0 7px; }
    .fh-card-score { margin-left: auto; padding: 0 7px; border-radius: 999px; color: #fff; font-weight: 800; font-size: .74rem;
      box-shadow: 0 0 8px -1px currentColor; text-shadow: 0 1px 1px rgba(0,0,0,.3); }
    .fh-card-where { margin-top: 4px; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fh-card-where span { font-weight: 400; color: var(--bs-secondary-color); }
    .fh-card-facts { display: flex; flex-wrap: wrap; gap: 2px 9px; margin-top: 6px; color: var(--bs-secondary-color); }
    .fh-card-facts b { color: var(--bs-body-color); }
    .fh-card-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 6px; align-items: center; }
    .fh-card-chip { display: inline-flex; align-items: center; gap: 4px; padding: 0 7px; border-radius: 999px; font-size: .7rem; font-weight: 600;
      border: 1px solid var(--bs-border-color); color: var(--bs-secondary-color); }
    .fh-card-chip.warn { color: #111; border-color: #f5b800; background: linear-gradient(135deg, #fff27a, #ffd400); }
    .fh-card-chip.bad { color: var(--fh-bad); border-color: color-mix(in srgb, var(--fh-bad) 50%, transparent); }
    .fh-card-end { width: 7px; height: 7px; border-radius: 50%; background: #ff9f1a; box-shadow: 0 0 5px #ff9f1a; }
  `],
})
export class CandidateBoard {
  /** The homes to show (already filtered and sorted by the list's sort). */
  readonly rows = input<Listing[]>([]);
  /** Every status in workflow order (the columns). */
  readonly statuses = input<string[]>([]);
  /** The end statuses, folded by default. */
  readonly terminal = input<string[]>([]);
  /** The statuses chosen in the status filter (empty: all): the other columns are hidden. */
  readonly visible = input<string[]>([]);
  readonly move = output<{ row: Listing; status: string }>();
  readonly open = output<Listing>();
  protected page = PAGE;
  protected shown = signal<Record<string, number>>({});
  protected unfolded = signal<Set<string>>(new Set());
  protected dragging = signal<string | null>(null);
  protected over = signal<string | null>(null);
  protected tone = statusTone;
  protected kr = fmtKr; protected num = fmtNum; protected score = fmtScore; protected color = scoreColor;

  protected columns = computed(() => {
    const vis = this.visible(), term = this.terminal();
    const by = new Map<string, Listing[]>(this.statuses().map((s) => [s, []]));
    for (const r of this.rows()) (by.get(r.status) ?? by.set(r.status, []).get(r.status)!).push(r);
    return [...by.entries()].filter(([s]) => !vis.length || vis.includes(s))
      .map(([status, rows]) => ({ status, rows, terminal: term.includes(status) }));
  });

  protected unfold(s: string): void {
    this.unfolded.update((set) => { const n = new Set(set); n.has(s) ? n.delete(s) : n.add(s); return n; });
  }
  protected more(s: string): void { this.shown.update((m) => ({ ...m, [s]: (m[s] ?? PAGE) + PAGE })); }
  protected dragStart(ev: DragEvent, r: Listing): void {
    ev.dataTransfer?.setData('text/plain', r.short_id);
    if (ev.dataTransfer) ev.dataTransfer.effectAllowed = 'move';
    this.dragging.set(r.short_id);
  }
  protected dragOver(ev: DragEvent, s: string): void {
    if (!this.dragging()) return;
    ev.preventDefault();
    if (ev.dataTransfer) ev.dataTransfer.dropEffect = 'move';
    this.over.set(s);
  }
  protected drop(ev: DragEvent, s: string): void {
    ev.preventDefault();
    const id = ev.dataTransfer?.getData('text/plain') || this.dragging();
    this.over.set(null);
    this.dragging.set(null);
    const row = this.rows().find((r) => r.short_id === id);
    if (row && row.status !== s) this.move.emit({ row, status: s });
  }
}
