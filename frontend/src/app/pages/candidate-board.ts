import { ChangeDetectionStrategy, Component, ElementRef, afterRenderEffect, computed, inject, input, output, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { fmtKr, fmtNum, fmtScore, furnishing, scoreColor } from '../format';
import { indexColour } from '../house/house-bubbles';
import { ValueScaleStore } from '../value-scale';
import { Listing } from '../models';
import { PetBadge } from '../components/pet-badge';
import { SiteLogo } from '../components/site-logo';
import { StatusBadge, statusTone } from '../components/status-badge';

/** How many cards a column shows before "Show more" (a busy first column stays light). */
const PAGE = 40;
/** A column with more cards than this becomes a deck: cards tucked under each other, unfolding under the pointer. */
const STACK_FROM = 10;
/** A tucked card's visible strip, px: the top of its photo with the id and the score. */
const PEEK = 58;
/** A deck shows more cards before "Show more": they take little room. */
const DECK_PAGE = 120;
/** How far a card opens by its distance (in cards) from the one under the pointer. */
const OPEN = [1, 0.45, 0.15];
/** A tucked card leans back like a file in a drawer (deg); the one under the pointer stands up. */
const TILT = 16;
/** How far the card under the pointer is pulled out towards you (px). */
const LIFT = 26;

/**
 * Candidates as a board: one column per workflow status (tags.yaml, in order), each home a card. Drag a card to
 * another column to change its status (the same call as the list's keys; logged with its time). The end statuses
 * (rejected, archived, assigned elsewhere) are folded to narrow columns that still take a dropped card; click one to
 * unfold it. Only homes that pass your hard filters are on the board. A column with more than 10 cards is a deck:
 * each card tucked under the next with its top strip showing; the one under the pointer slides open, its neighbours
 * half open.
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
          @let deck = c.rows.length > stackFrom;
          <div class="fh-col-body" [class.deck]="deck" (mousemove)="deck && deckMove($event)" (mouseleave)="deck && deckLeave($event)">
            @for (r of c.rows.slice(0, limit(c.status, deck)); track r.short_id; let k = $index) {
              <article class="fh-bcard" draggable="true" [class.dragging]="dragging() === r.short_id" [attr.data-id]="r.short_id"
                [attr.data-k]="k" [style.margin-top.px]="deck ? tuck(c.rows, k) : null"
                (dragstart)="dragStart($event, r)" (dragend)="dragging.set(null); over.set(null)" (dblclick)="open.emit(r)">
                <div class="fh-bcard-hero" [class.nophoto]="!r.photo_urls.length">
                  @if (r.photo_urls.length) { <img [src]="r.photo_urls[0]" alt="" loading="lazy" draggable="false" /> }
                  @else { <span class="fh-bcard-nophoto">no photo</span> }
                  <a class="fh-id-badge fh-bcard-id" [routerLink]="['/candidates', r.short_id]" draggable="false">{{ r.short_id }}</a>
                  <span class="fh-bcard-score" [style.--sc]="color(r.score)" title="Score">{{ score(r.score) }}</span>
                  @if (r.origin_site) { <fh-site-logo class="fh-bcard-site" [slug]="r.origin_site" /> }
                  @if (r.photo_urls.length > 1) { <span class="fh-bcard-pics" title="Photos">▣ {{ r.photo_urls.length }}</span> }
                </div>
                <div class="fh-bcard-body">
                  <div class="fh-bcard-where" [title]="r.address_raw ?? ''">{{ r.area }}</div>
                  <div class="fh-bcard-addr" [title]="r.address_raw ?? ''">{{ r.address_raw }}@if (r.zone_name && r.zone_name !== r.area) {<span> · {{ r.zone_name }}</span>}</div>
                  @let rr = values.rate(r, 'rent_sek'); @let rs = values.rate(r, 'size_m2'); @let mv = values.moveIn(r);
                  <div class="fh-bcard-tiles">
                    <div class="fh-bcard-tile" [style.--c]="rr?.colour" [title]="(rr?.title ?? '') || kr(r.rent_sek)"><span>Rent, kr</span><b>{{ rent(r.rent_sek) }}</b></div>
                    <div class="fh-bcard-tile" [style.--c]="rs?.colour" [title]="rs?.title ?? ''"><span>Size</span><b>{{ num(r.size_m2, ' m²') }}</b>
                      <small>{{ num(r.rooms_rok) }} rok</small></div>
                    <div class="fh-bcard-tile" [style.--c]="mv?.colour" [title]="mv?.title ?? ''"><span>Move in</span>
                      <b>{{ r.move_in_now ? 'Now' : r.available_from ? (r.available_from | date: 'd MMM') : '?' }}</b></div>
                    <div class="fh-bcard-tile access" title="Transport and services from the exact address, 0-100"><span>Access</span>
                      <b><i [style.color]="idx(r.house_transport)">{{ int(r.house_transport) || '–' }}</i><em>/</em><i [style.color]="idx(r.house_services)">{{ int(r.house_services) || '–' }}</i></b></div>
                  </div>
                  <div class="fh-bcard-badges">
                    <fh-pet-badge [status]="r.pet_status" [source]="r.pet_source" [evidence]="r.pet_evidence" prefix="pets " />
                    @if (r.contract_type) { <span class="fh-bcard-chip contract" [title]="r.contract_end ? 'Fixed term, until ' + r.contract_end : 'No end date given'">{{ r.contract_type.replace('_', '-') }}@if (r.contract_end) {<i class="fh-bcard-end"></i>}</span> }
                    @if (r.floor != null) { <span class="fh-bcard-chip">floor {{ r.floor }}</span> }
                    @if (r.has_elevator) { <span class="fh-bcard-chip yes">lift</span> }
                    @if (r.has_balcony) { <span class="fh-bcard-chip yes">balcony</span> }
                    @if (furnishing(r); as f) { <span class="fh-bcard-chip">{{ f }}</span> }
                    @if (r.issue_codes?.length) { <span class="fh-bcard-chip warn" [title]="r.issue_codes!.length + ' issues'">⚠ {{ r.issue_codes!.length }}</span> }
                    @if (r.ad_open === false) { <span class="fh-bcard-chip bad">ad closed</span> }
                  </div>
                </div>
              </article>
            }
            @if (c.rows.length > limit(c.status, deck)) {
              <button type="button" class="fh-col-more" (click)="more(c.status, deck)">Show {{ c.rows.length - limit(c.status, deck) }} more</button>
            }
            @if (!c.rows.length) { <div class="fh-col-empty">Drop a home here</div> }
          </div>
        }
      </section>
    }
  </div>`,
  styles: [`
    .fh-board { display: flex; gap: 10px; align-items: stretch; overflow-x: auto; padding: 2px 2px 10px; min-height: 60vh; }
    .fh-col { flex: 0 0 312px; width: 312px; min-width: 0; display: flex; flex-direction: column; max-height: calc(100vh - 190px); border-radius: 14px;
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
    .fh-bcard { flex: none; min-width: 0; border-radius: 13px; overflow: hidden; background: var(--bs-body-bg); cursor: grab; font-size: .8rem;
      border: 1px solid color-mix(in srgb, var(--tone) 22%, var(--bs-border-color)); box-shadow: 0 3px 12px -6px rgba(0,0,0,.5);
      transition: transform .12s, box-shadow .15s, opacity .15s, border-color .15s; }
    .fh-bcard:hover { transform: translateY(-2px); border-color: color-mix(in srgb, var(--tone) 65%, transparent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--tone) 22%, transparent), 0 10px 22px -10px var(--tone); }
    .fh-bcard.dragging { opacity: .45; }
    /* the deck, like files in an archive drawer: each card tucked under the next, leaning back, its top strip showing;
       the card under the finger stands up and is pulled out, its neighbours half up. Only transforms move (the GPU
       animates them): the tucking margins are fixed after render, so a move never recomputes the column's layout. */
    .fh-col-body.deck { gap: 0; padding-bottom: 40px; }
    .fh-col-body.deck .fh-bcard { position: relative; transform-origin: 50% 0;
      transform: perspective(900px) rotateX(${TILT}deg);
      transition: transform .3s cubic-bezier(.2,.8,.2,1), box-shadow .3s, border-color .2s;
      box-shadow: 0 -8px 16px -10px rgba(0,0,0,.75), 0 3px 12px -6px rgba(0,0,0,.5); }
    .fh-col-body.deck .fh-bcard:hover { transform: perspective(900px) rotateX(${TILT}deg); }
    .fh-col-body.deck .fh-bcard.opened { z-index: 2; border-color: color-mix(in srgb, var(--tone) 70%, transparent);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--tone) 35%, transparent), 0 18px 30px -14px var(--tone), 0 -8px 16px -10px rgba(0,0,0,.75); }
    @media (prefers-reduced-motion: reduce) { .fh-col-body.deck .fh-bcard { transition: none; } }
    .fh-bcard-hero { position: relative; height: 128px; background: #1d1d24; }
    .fh-bcard-hero img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .fh-bcard-hero::after { content: ''; position: absolute; inset: 0; pointer-events: none;
      background: linear-gradient(180deg, rgba(0,0,0,.45) 0%, rgba(0,0,0,0) 34%, rgba(0,0,0,0) 62%, rgba(0,0,0,.55) 100%); }
    .fh-bcard-hero.nophoto { height: 64px; background: linear-gradient(135deg, color-mix(in srgb, var(--tone) 35%, #1d1d24), #1d1d24 70%); }
    .fh-bcard-nophoto { position: absolute; left: 50%; top: 50%; transform: translate(-50%, -50%); font-size: .72rem; color: rgba(255,255,255,.5); }
    .fh-bcard-id { position: absolute; z-index: 1; left: 8px; top: 8px; font-size: .74rem; padding: 0 8px; }
    .fh-bcard-score { position: absolute; z-index: 1; right: 8px; top: 7px; padding: 1px 9px; border-radius: 999px; color: #fff; font-weight: 800;
      font-size: .82rem; background: var(--sc); text-shadow: 0 1px 1px rgba(0,0,0,.35);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--sc) 35%, transparent), 0 0 14px -2px var(--sc); }
    .fh-bcard-site { position: absolute; z-index: 1; left: 8px; bottom: 7px; }
    .fh-bcard-pics { position: absolute; z-index: 1; right: 8px; bottom: 7px; padding: 0 7px; border-radius: 999px; font-size: .68rem;
      font-weight: 700; color: #fff; background: rgba(0,0,0,.55); }
    .fh-bcard-body { padding: 8px 10px 10px; }
    .fh-bcard-where { font-weight: 700; font-size: .88rem; color: var(--bs-emphasis-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fh-bcard-addr { font-size: .74rem; color: var(--bs-secondary-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fh-bcard-tiles { display: grid; grid-template-columns: minmax(0, 1.2fr) repeat(3, minmax(0, 1fr)); gap: 4px; margin-top: 8px; }
    .fh-bcard-tile { min-width: 0; padding: 3px 5px 4px; border-radius: 8px; border: 1px solid var(--bs-border-color);
      border-top: 2px solid var(--c, var(--fh-violet-soft)); background: color-mix(in srgb, var(--c, transparent) 7%, transparent); }
    .fh-bcard-tile span { display: block; font-size: .58rem; font-weight: 700; letter-spacing: .05em; text-transform: uppercase;
      color: var(--bs-secondary-color); }
    .fh-bcard-tile b { display: block; font-size: .8rem; font-weight: 800; color: var(--c, var(--bs-body-color)); white-space: nowrap;
      overflow: hidden; text-overflow: ellipsis; }
    .fh-bcard-tile small { display: block; font-size: .66rem; color: var(--bs-secondary-color); }
    .fh-bcard-tile.access b { display: flex; gap: 2px; align-items: baseline; }
    .fh-bcard-tile.access i { font-style: normal; } .fh-bcard-tile.access em { font-style: normal; font-weight: 400; color: var(--bs-secondary-color); }
    .fh-bcard-badges { display: flex; flex-wrap: wrap; gap: 4px; margin-top: 8px; align-items: center; }
    .fh-bcard-chip { display: inline-flex; align-items: center; gap: 4px; padding: 0 8px; border-radius: 999px; font-size: .7rem; font-weight: 600;
      border: 1px solid var(--bs-border-color); color: var(--bs-secondary-color); }
    .fh-bcard-chip.contract { color: #19b8e6; border-color: color-mix(in srgb, #19b8e6 55%, transparent); background: rgba(25,184,230,.08); }
    .fh-bcard-chip.yes { color: var(--fh-good); border-color: color-mix(in srgb, var(--fh-good) 50%, transparent); background: rgba(31,157,85,.08); }
    .fh-bcard-chip.warn { color: #111; border-color: #f5b800; background: linear-gradient(135deg, #fff27a, #ffd400); }
    .fh-bcard-chip.bad { color: var(--fh-bad); border-color: color-mix(in srgb, var(--fh-bad) 50%, transparent); }
    .fh-bcard-end { width: 7px; height: 7px; border-radius: 50%; background: #ff9f1a; box-shadow: 0 0 5px #ff9f1a; }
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
  /** The table's colours for rent, size and move-in. */
  protected values = inject(ValueScaleStore);
  protected idx = indexColour;
  /** "7 235": the rent without its unit (the tile says kr). */
  protected rent = (v: number | null | undefined) => (v == null ? '?' : Math.round(v).toLocaleString('sv-SE'));
  protected int = (v: number | null | undefined) => (v == null ? '' : Math.round(v));
  protected furnishing = furnishing;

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
  protected more(s: string, deck = false): void {
    this.shown.update((m) => ({ ...m, [s]: this.limit(s, deck) + (deck ? DECK_PAGE : PAGE) }));
  }
  protected stackFrom = STACK_FROM;
  protected limit(s: string, deck: boolean): number { return this.shown()[s] ?? (deck ? DECK_PAGE : PAGE); }

  // ── the deck ───────────────────────────────────────────
  /** Each card's own height (its margin aside), measured after each render, by short id. */
  private heights = signal<Record<string, number>>({});
  private host = inject(ElementRef<HTMLElement>);
  private frame = 0;
  /** The card under the pointer, per deck (its column body). */
  private dealt = new WeakMap<HTMLElement, number | null>();

  constructor() {
    afterRenderEffect(() => {
      this.columns(); this.shown(); this.unfolded();
      const next: Record<string, number> = {};
      let changed = false;
      const old = this.heights();
      for (const el of (this.host.nativeElement as HTMLElement).querySelectorAll<HTMLElement>('.fh-col-body.deck .fh-bcard')) {
        const id = el.dataset['id']!, h = el.offsetHeight;
        next[id] = h;
        if (old[id] !== h) changed = true;
      }
      if (changed) this.heights.set({ ...old, ...next });
    });
  }
  /** Card k slides up over the card before it, leaving its top strip showing (fixed: unfolding moves transforms only). */
  protected tuck(rows: Listing[], k: number): number {
    return k === 0 ? 0 : -Math.max(0, (this.heights()[rows[k - 1].short_id] ?? 300) - PEEK);
  }
  /** The pointer moves over a deck: the card it is on (from the event, no measuring) opens, once it changes. */
  protected deckMove(ev: MouseEvent): void {
    if (this.dragging()) return;
    const card = (ev.target as Element).closest<HTMLElement>('.fh-bcard');
    const body = ev.currentTarget as HTMLElement;
    if (!card || !body.contains(card)) return;
    const k = Number(card.dataset['k']);
    if (this.dealt.get(body) === k) return;
    this.dealt.set(body, k);
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.deal(body, k));
  }
  protected deckLeave(ev: MouseEvent): void {
    const body = ev.currentTarget as HTMLElement;
    this.dealt.set(body, null);
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.deal(body, null));
  }
  /**
   * Deals the deck around card `focus` (null: all tucked): every card after an opened one moves down by the part of it
   * that opened, and stands up as much as it is open. Writes transforms only (heights come from the last render).
   */
  private deal(body: HTMLElement, focus: number | null): void {
    const h = this.heights();
    let shift = 0;
    body.querySelectorAll<HTMLElement>(':scope > .fh-bcard').forEach((el, k) => {
      const open = focus == null ? 0 : (OPEN[Math.abs(k - focus)] ?? 0);
      el.style.transform = `perspective(900px) translate3d(0, ${shift}px, ${open * LIFT}px) rotateX(${TILT * (1 - open)}deg)`;
      el.classList.toggle('opened', open === 1);
      shift += Math.max(0, (h[el.dataset['id']!] ?? 300) - PEEK) * open;
    });
  }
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
