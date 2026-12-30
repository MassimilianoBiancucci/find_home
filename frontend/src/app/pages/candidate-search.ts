import { Component, ElementRef, computed, inject, input, output, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { catchError, debounceTime, map, of, switchMap } from 'rxjs';
import { fmtKr, fmtNum, fmtScore, scoreColor } from '../format';
import { Listing, ListingHit } from '../models';
import { ApiService } from '../services/api.service';
import { CandidateFiltersStore } from './candidate-filters';

// ── Matching (pure): every word typed must be found; case and accents do not count ("sodermalm" finds Södermalm) ──

export const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
export const words = (q: string): string[] => fold(q).split(/[\s,]+/).filter(Boolean);

/** A home's folded search text, made once per loaded row: what names it, and apart from it the ad's own text. */
const cache = new WeakMap<Listing, { main: string; ad: string }>();
function textOf(l: Listing): { main: string; ad: string } {
  let t = cache.get(l);
  if (!t) {
    t = { main: fold([l.short_id, l.address_raw, l.area, l.zone_name, l.title, l.origin_site, ...(l.found_on ?? [])].filter(Boolean).join(' ')),
      ad: fold(l.description_excerpt ?? '') };
    cache.set(l, t);
  }
  return t;
}
/** The homes matching what is typed; `inAd` also reads the ad's text. An empty search keeps the same array. */
export function searchRows(rows: Listing[], q: string, inAd = false): Listing[] {
  const w = words(q);
  if (!w.length) return rows;
  return rows.filter((l) => { const t = textOf(l); return w.every((x) => t.main.includes(x) || (inAd && t.ad.includes(x))); });
}

/** Areas and zones named like the text (all of them, the largest first, when it is empty), with their homes. */
export function placeHits(rows: Listing[], q: string, max = 6): { name: string; n: number }[] {
  const w = words(q), names = new Map<string, string>();
  for (const l of rows) for (const n of [l.area, l.zone_name]) {
    if (!n) continue;
    const f = fold(n);
    if (!names.has(f) && w.every((x) => f.includes(x))) names.set(f, n);
  }
  const typed = w.join(' ');
  if (names.has(typed)) names.delete(typed);                    // already what is typed
  const count = new Map([...names.keys()].map((f) => [f, 0]));
  for (const l of rows) for (const f of new Set([fold(l.area ?? ''), fold(l.zone_name ?? '')])) if (count.has(f)) count.set(f, count.get(f)! + 1);
  const starts = (f: string) => (w.length && f.startsWith(w[0]) ? 1 : 0);
  return [...count].sort(([a, x], [b, y]) => starts(b) - starts(a) || y - x).slice(0, max)
    .map(([f]) => ({ name: names.get(f)!, n: searchRows(rows, names.get(f)!).length }));
}

/** The best homes for the text: its id first, then an address that starts with it, then the score. */
export function homeHits(found: Listing[], q: string, max = 3): Listing[] {
  const f = fold(q.trim());
  const rank = (l: Listing) => (fold(l.short_id).replace('l-', '').startsWith(f.replace('l-', '')) ? 2 : 0) + (fold(l.address_raw ?? '').startsWith(f) ? 1 : 0);
  return [...found].sort((a, b) => rank(b) - rank(a) || (b.score ?? -1) - (a.score ?? -1)).slice(0, max);
}

/** Text cut into matched and unmatched pieces, to mark what was typed. */
export function pieces(text: string, q: string): { t: string; hit: boolean }[] {
  const chars = [...text], f = chars.map((c) => fold(c)), hit = chars.map(() => false);
  const at: number[] = [];
  f.forEach((c, i) => { for (let k = 0; k < c.length; k++) at.push(i); });
  const flat = f.join('');
  for (const w of words(q)) for (let i = flat.indexOf(w); i >= 0; i = flat.indexOf(w, i + w.length)) for (let k = i; k < i + w.length; k++) hit[at[k]] = true;
  const out: { t: string; hit: boolean }[] = [];
  chars.forEach((c, i) => { const last = out.at(-1); if (last && last.hit === hit[i]) last.t += c; else out.push({ t: c, hit: hit[i] }); });
  return out;
}

const RECENT_KEY = 'fh.candidates.searches';
const readRecent = (): string[] => {
  try { const v = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]'); return Array.isArray(v) ? v.filter((x) => typeof x === 'string') : []; } catch { return []; }
};

type Option = { id: string; run: () => void };

/**
 * The Candidates search bar. The list below follows every character (the page filters the homes it already holds);
 * the suggestions add what the list cannot show: areas and zones to jump to, the best homes to open, the homes your
 * filters hide (asked to the server on every change), and a search in the ads' own text.
 * Keys: / focuses it, ↑ ↓ choose a suggestion, Enter takes it, Esc closes, then clears.
 */
@Component({
  selector: 'fh-candidate-search',
  template: `
  <div class="fh-sb" [class.open]="open()" [class.has]="!!fs.search()" (focusout)="left($event)">
    <svg class="fh-sb-icon" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="M15.5 15.5 21 21" /></svg>
    <input #box id="fh-cand-search" type="text" autocomplete="off" spellcheck="false" placeholder="Search an address, an area, an id…"
      role="combobox" aria-label="Search the candidates" aria-controls="fh-sb-list" aria-autocomplete="list" [attr.aria-expanded]="open()"
      [attr.aria-activedescendant]="active() >= 0 ? dom(options()[active()].id) : null"
      [value]="fs.search()" (input)="typed(box.value)" (focus)="open.set(true)" (click)="open.set(true)" (keydown)="key($event)" />
    @if (fs.searchAds()) {
      <button type="button" class="fh-sb-ad" (click)="fs.searchAds.set(false)" title="Also reading the ads' text: click to stop">in ad text ✕</button>
    }
    @if (fs.search()) {
      <span class="fh-sb-n" role="status"><b>{{ shown() }}</b> home{{ shown() === 1 ? '' : 's' }}</span>
      <button type="button" class="fh-sb-x" aria-label="Clear the search" title="Clear (Esc)" (click)="clear(); box.focus()">✕</button>
    } @else { <kbd title="Press / to search">/</kbd> }

    @if (open() && options().length) {
      <div class="fh-sb-list" id="fh-sb-list" role="listbox" aria-label="Suggestions" (mousedown)="$event.preventDefault()">
        <div class="fh-sb-col narrow">
        @if (recent().length) {
          <div class="fh-sb-h">Recent</div>
          <div class="fh-sb-chips">@for (r of recent(); track r) {
            <button type="button" role="option" tabindex="-1" class="fh-sb-chip" [id]="dom('r:' + r)" [class.on]="isOn('r:' + r)" [attr.aria-selected]="isOn('r:' + r)" (click)="take(r)">↺ {{ r }}</button> }</div>
        }
        @if (places().length) {
          <div class="fh-sb-h">Areas</div>
          <div class="fh-sb-chips">@for (p of places(); track p.name) {
            <button type="button" role="option" tabindex="-1" class="fh-sb-chip area" [id]="dom('p:' + p.name)" [class.on]="isOn('p:' + p.name)" [attr.aria-selected]="isOn('p:' + p.name)" (click)="take(p.name)">
              <span>@for (x of cut(p.name); track $index) { <span [class.hit]="x.hit">{{ x.t }}</span> }</span> <small>{{ p.n }}</small></button> }</div>
        }
        @if (adCount()) {
          <button type="button" role="option" tabindex="-1" class="fh-sb-row ad" id="fh-sb-ad" [class.on]="isOn('ad')" [attr.aria-selected]="isOn('ad')" (click)="inAds()">
            <span class="fh-sb-where">Look in the ads' text too</span><em>+{{ adCount() }} home{{ adCount() === 1 ? '' : 's' }}</em></button>
        }
        </div>
        @if (homes().length) {
          <div class="fh-sb-col">
          <div class="fh-sb-h">Homes</div>
          @for (l of homes(); track l.short_id) {
            <button type="button" role="option" tabindex="-1" class="fh-sb-row" [id]="'fh-sb-h:' + l.short_id" [class.on]="isOn('h:' + l.short_id)" [attr.aria-selected]="isOn('h:' + l.short_id)" (click)="go(l.short_id)">
              <span class="fh-sb-pic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 11.5 12 4.5l8.5 7M6 10v9.5h12V10M10 19.5v-5h4v5" /></svg>@if (l.photo_urls[0]; as src) { <img #im [src]="src" alt="" loading="lazy" (error)="im.hidden = true" /> }</span>
              <span class="fh-sb-where"><b>@for (x of cut(l.address_raw || l.title || l.short_id); track $index) { <span [class.hit]="x.hit">{{ x.t }}</span> }</b>
                <small>{{ l.short_id }} · {{ l.area }} · {{ facts(l) }}</small></span>
              <strong [style.color]="colour(l.score)">{{ score(l.score) }}</strong></button>
          }
          </div>
        }
        @if (hidden().length) {
          <div class="fh-sb-col">
          <div class="fh-sb-h">Not in the list: hidden by your filters</div>
          @for (l of hidden(); track l.short_id) {
            <button type="button" role="option" tabindex="-1" class="fh-sb-row off" [id]="'fh-sb-x:' + l.short_id" [class.on]="isOn('x:' + l.short_id)" [attr.aria-selected]="isOn('x:' + l.short_id)" (click)="go(l.short_id)">
              <span class="fh-sb-pic"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3.5 11.5 12 4.5l8.5 7M6 10v9.5h12V10M10 19.5v-5h4v5" /></svg>@if (l.photo; as src) { <img #im [src]="src" alt="" loading="lazy" (error)="im.hidden = true" /> }</span>
              <span class="fh-sb-where"><b>@for (x of cut(l.address_raw || l.title || l.short_id); track $index) { <span [class.hit]="x.hit">{{ x.t }}</span> }</b>
                <small>{{ l.short_id }} · {{ l.area }} · {{ facts(l) }}</small></span>
              <em>{{ why(l) }}</em></button>
          }
          </div>
        }
      </div>
    }
  </div>`,
  styles: [`
    :host { display: block; container-type: inline-size; margin: 0 0 10px; }
    .fh-sb { position: relative; display: flex; align-items: center; gap: 8px; max-width: 760px; height: 34px; padding: 0 5px 0 12px; border-radius: 999px;
      border: 1.5px solid transparent; background: linear-gradient(var(--bs-body-bg), var(--bs-body-bg)) padding-box, linear-gradient(110deg, #ff6ad5, #c43dff 50%, #6a5cff) border-box;
      box-shadow: 0 0 0 2px rgba(196, 61, 255, .10), 0 6px 20px -8px rgba(196, 61, 255, .55); transition: box-shadow .15s; }
    .fh-sb:hover, .fh-sb.has { box-shadow: 0 0 0 3px rgba(196, 61, 255, .14), 0 8px 24px -8px rgba(196, 61, 255, .7); }
    .fh-sb:focus-within { box-shadow: 0 0 0 3px rgba(196, 61, 255, .22), 0 10px 30px -8px rgba(196, 61, 255, .85); }
    .fh-sb-icon { flex: none; width: 16px; height: 16px; fill: none; stroke: #c43dff; stroke-width: 2.6; stroke-linecap: round; filter: drop-shadow(0 0 4px rgba(196, 61, 255, .55)); }
    input { flex: 1; min-width: 0; height: 100%; border: 0; outline: 0; background: transparent; color: var(--bs-emphasis-color); font-size: .9rem; font-weight: 500; }
    input::placeholder { color: var(--bs-secondary-color); font-weight: 400; }
    kbd { margin-right: 6px; padding: 1px 8px; border-radius: 6px; font-size: .74rem; color: var(--bs-secondary-color); background: transparent; border: 1px solid var(--bs-border-color); }
    .fh-sb-n { flex: none; padding: 1px 9px; border-radius: 999px; font-size: .74rem; color: #fff; background: linear-gradient(135deg, #c43dff, #6a5cff); box-shadow: 0 0 10px -2px #c43dff;
      font-variant-numeric: tabular-nums; }
    .fh-sb-x { flex: none; width: 24px; height: 24px; line-height: 1; border: 0; border-radius: 50%; background: transparent; color: var(--bs-secondary-color); }
    .fh-sb-x:hover { background: var(--fh-violet-soft); color: var(--fh-violet); }
    .fh-sb-ad { flex: none; border: 1px solid #ffa51f; border-radius: 999px; background: rgba(255, 165, 31, .16); color: inherit; font-size: .72rem; padding: 1px 9px; }
    .fh-sb-list { position: absolute; z-index: 30; top: calc(100% + 8px); left: 0; width: max-content; min-width: 100%; max-width: 100cqw; padding: 6px 8px 8px;
      display: flex; flex-wrap: wrap; gap: 4px 12px; max-height: 70vh; overflow-y: auto; border-radius: 16px;
      background: var(--bs-body-bg); border: 1px solid color-mix(in srgb, #c43dff 45%, var(--bs-border-color)); box-shadow: 0 18px 44px -14px rgba(0, 0, 0, .55), 0 0 22px -8px rgba(196, 61, 255, .7); }
    .fh-sb-col { flex: 1 1 320px; min-width: 0; max-width: 460px; } .fh-sb-col.narrow { flex: 1 1 240px; max-width: 360px; }
    .fh-sb-h { padding: 5px 8px 3px; font-size: .68rem; text-transform: uppercase; letter-spacing: .06em; color: var(--bs-secondary-color); }
    .fh-sb-chips { display: flex; flex-wrap: wrap; gap: 6px; padding: 2px 6px 6px; }
    .fh-sb-chip { border: 1px solid color-mix(in srgb, var(--fh-violet) 55%, transparent); border-radius: 999px; padding: 2px 11px; font-size: .8rem; font-weight: 600; color: inherit; background: var(--fh-violet-soft); }
    .fh-sb-chip small { margin-left: 5px; opacity: .7; font-weight: 500; }
    .fh-sb-chip:hover, .fh-sb-chip.on { color: #fff; border-color: transparent; background: linear-gradient(135deg, #ff6ad5, #c43dff 50%, #6a5cff); box-shadow: 0 0 12px -2px #c43dff; }
    .fh-sb-row { display: flex; align-items: center; gap: 10px; width: 100%; padding: 5px 8px; border: 0; border-radius: 10px; background: transparent; color: inherit; text-align: left; }
    .fh-sb-row:hover, .fh-sb-row.on { background: var(--fh-violet-soft); box-shadow: inset 3px 0 0 var(--fh-violet); }
    /* a small house where a home has no photo, or its photo does not load */
    .fh-sb-pic { position: relative; flex: none; display: grid; place-items: center; width: 44px; height: 34px; border-radius: 7px; overflow: hidden;
      background: linear-gradient(135deg, rgba(255, 106, 213, .18), rgba(106, 92, 255, .24)); box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--fh-violet) 35%, transparent); }
    .fh-sb-pic svg { width: 21px; height: 21px; fill: none; stroke: var(--fh-violet); stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
    .fh-sb-pic img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
    .fh-sb-row.off img { filter: grayscale(.8); opacity: .7; }
    .fh-sb-where { flex: 1; min-width: 0; font-size: .86rem; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fh-sb-where b { font-weight: 600; } .fh-sb-where small { display: block; font-size: .72rem; color: var(--bs-secondary-color); overflow: hidden; text-overflow: ellipsis; }
    .fh-sb-row strong { font-variant-numeric: tabular-nums; } .fh-sb-row em { flex: none; font-style: normal; font-size: .72rem; color: var(--bs-secondary-color); }
    .hit { background: linear-gradient(transparent 55%, rgba(196, 61, 255, .45) 55%); }
  `],
})
export class CandidateSearch {
  /** The homes the search looks in: the list with every filter but the search. */
  readonly pool = input.required<Listing[]>();
  /** How many homes the page shows for the search. */
  readonly shown = input.required<number>();
  /** A home picked from the suggestions. */
  readonly openHome = output<string>();
  protected fs = inject(CandidateFiltersStore);
  private api = inject(ApiService);
  private box = viewChild.required<ElementRef<HTMLInputElement>>('box');
  protected open = signal(false);
  private pick = signal(-1);
  private saved = signal(readRecent());

  protected found = computed(() => searchRows(this.pool(), this.fs.search(), this.fs.searchAds()));
  protected recent = computed(() => (this.typedText() ? [] : this.saved()));
  protected places = computed(() => (this.open() ? placeHits(this.pool(), this.fs.search()) : []));
  protected homes = computed(() => (this.open() && this.typedText() ? homeHits(this.found(), this.fs.search()) : []));
  /** Homes that match only in the ad's text. */
  protected adCount = computed(() => (this.open() && this.typedText().length > 2 && !this.fs.searchAds()
    ? searchRows(this.pool(), this.fs.search(), true).length - this.found().length : 0));
  private typedText = computed(() => this.fs.search().trim());

  /** The server's matches over every listing, asked as you type; an older answer never replaces a newer one. */
  private hits = toSignal(toObservable(this.typedText).pipe(debounceTime(60),
    switchMap((q) => (q ? this.api.searchListings(q).pipe(map((r) => ({ q, items: r.items })), catchError(() => of({ q, items: [] as ListingHit[] })))
      : of({ q, items: [] as ListingHit[] }))), takeUntilDestroyed()), { initialValue: { q: '', items: [] as ListingHit[] } });
  protected hidden = computed(() => {
    const h = this.hits(), q = this.typedText();
    if (!this.open() || !q || !h.items.length) return [];
    const inList = new Set(this.found().map((l) => l.short_id)), w = words(q);
    // the last answer stays while the next one is on its way, cut to what is typed now
    return h.items.filter((l) => !inList.has(l.short_id) && (h.q === q || w.every((x) => fold([l.short_id, l.address_raw, l.area, l.title].join(' ')).includes(x)))).slice(0, 3);
  });

  protected options = computed<Option[]>(() => [
    ...this.recent().map((r) => ({ id: `r:${r}`, run: () => this.take(r) })),
    ...this.places().map((p) => ({ id: `p:${p.name}`, run: () => this.take(p.name) })),
    ...(this.adCount() ? [{ id: 'ad', run: () => this.inAds() }] : []),
    ...this.homes().map((l) => ({ id: `h:${l.short_id}`, run: () => this.go(l.short_id) })),
    ...this.hidden().map((l) => ({ id: `x:${l.short_id}`, run: () => this.go(l.short_id) })),
  ]);
  protected active = computed(() => Math.min(this.pick(), this.options().length - 1));
  /** An option's element id (no spaces: aria-activedescendant points at it). */
  protected dom(id: string): string { return `fh-sb-${id.replace(/\s/g, '_')}`; }
  protected isOn(id: string): boolean { return this.options()[this.active()]?.id === id; }

  protected cut = (t: string) => pieces(t, this.fs.search());
  protected colour = scoreColor; protected score = fmtScore;
  protected facts(l: Pick<Listing, 'rooms_rok' | 'size_m2' | 'rent_sek'>): string {
    return [l.rooms_rok != null ? `${fmtNum(l.rooms_rok)} rok` : '', l.size_m2 != null ? `${fmtNum(l.size_m2)} m²` : '', l.rent_sek != null ? fmtKr(l.rent_sek) : ''].filter(Boolean).join(' · ');
  }
  protected why(l: ListingHit): string {
    return l.status === 'rejected' || l.status === 'archived' ? l.status : l.rejected_by?.length ? 'fails a hard filter' : l.ad_open === false ? 'ad closed' : 'filtered out';
  }

  protected typed(v: string): void {
    this.pick.set(-1);
    this.open.set(true);
    this.fs.search.set(v);
    if (!v.trim()) this.fs.searchAds.set(false);
  }
  /** Search this text and show the list. */
  protected take(q: string): void { this.typed(q); this.done(); }
  protected inAds(): void { this.fs.searchAds.set(true); this.done(); }
  protected go(id: string): void { this.done(); this.openHome.emit(id); }
  protected clear(): void { this.typed(''); }
  /** Close the suggestions and remember the search. */
  private done(): void {
    this.open.set(false);
    this.pick.set(-1);
    const q = this.typedText();
    if (!q) return;
    this.saved.update((all) => [q, ...all.filter((x) => fold(x) !== fold(q))].slice(0, 6));
    try { localStorage.setItem(RECENT_KEY, JSON.stringify(this.saved())); } catch { /* storage unavailable */ }
  }
  protected left(ev: FocusEvent): void {
    if (!(ev.currentTarget as HTMLElement).contains(ev.relatedTarget as Node | null)) { this.open.set(false); this.pick.set(-1); }
  }
  protected key(ev: KeyboardEvent): void {
    const n = this.options().length;
    if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') {
      ev.preventDefault();
      if (!this.open()) { this.open.set(true); return; }
      if (n) this.pick.set(ev.key === 'ArrowDown' ? (this.active() + 1) % n : (this.active() <= 0 ? n : this.active()) - 1);
      queueMicrotask(() => document.getElementById(this.dom(this.options()[this.active()]?.id ?? ''))?.scrollIntoView?.({ block: 'nearest' }));
    } else if (ev.key === 'Enter') {
      const o = this.open() ? this.options()[this.active()] : undefined;
      if (o) o.run(); else { this.done(); this.box().nativeElement.blur(); }       // the list has the keys again (j k Enter …)
    } else if (ev.key === 'Escape') {
      if (this.open()) this.open.set(false); else if (this.fs.search()) this.clear(); else this.box().nativeElement.blur();
    }
  }
}
