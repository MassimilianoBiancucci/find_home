import { Component, HostListener, computed, effect, input, linkedSignal, signal, untracked } from '@angular/core';
import { InfoButton } from './info';

type Tab = 'photos' | 'plans';

/** A floor plan's kind, from the listing's attributes.floorplans (classified once by the backend). */
export interface FloorPlanMeta { url: string; kind: 'image' | 'pdf' | 'viewer'; preview?: string | null; unit?: string | null; }
/** How a plan that is not an image is shown: a link card. */
interface PlanCard { label: string; sub: string; }

/**
 * Photo gallery of a listing: Photos / Floor plans tabs, a main image with a thumbnail strip, and a full-screen
 * viewer (arrow keys, Esc, swipe, double-click for 1:1). Images load lazily from the listing site's own URLs.
 * `compact` shows only a strip of three thumbnails (map panel); a click opens the viewer. `band` makes the gallery
 * fold (listing page): folded, the tabs and every thumbnail in one scrolling band; a thumbnail or the toggle unfolds
 * it to the main image on that photo. In band mode only the ⛶ button opens the full-screen viewer.
 */
@Component({
  selector: 'fh-gallery',
  imports: [InfoButton],
  template: `
  @if (compact()) {
    @if (all().length) {
      <div class="fh-gal-strip">
        @for (u of all().slice(0, 3); track u; let i = $index) {
          <button type="button" class="fh-gal-thumb" (click)="openViewer('photos', i)" [attr.aria-label]="'Photo ' + (i + 1)">
            <img [src]="u" loading="lazy" decoding="async" alt="" (error)="broken(u)" />
            @if (i === 2 && all().length > 3) { <span class="fh-gal-more">+{{ all().length - 3 }}</span> }
          </button>
        }
      </div>
    }
  } @else {
    <section class="fh-gal">
      <header class="fh-gal-head">
        @if (band()) {
          <button type="button" class="fh-hcard-tg fh-gal-fold" [attr.aria-expanded]="!folded()" (click)="folded.set(!folded())"
            [title]="folded() ? 'Show the large photo' : 'Thumbnails only'" [attr.aria-label]="folded() ? 'Show the large photo' : 'Thumbnails only'"></button>
        }
        <div class="fh-gal-tabs" role="tablist">
          <button type="button" role="tab" [class.active]="tab() === 'photos'" [attr.aria-selected]="tab() === 'photos'" (click)="setTab('photos')">
            Photos <span>{{ shown('photos').length }}</span></button>
          @if (shown('plans').length) {
            <button type="button" role="tab" [class.active]="tab() === 'plans'" [attr.aria-selected]="tab() === 'plans'" (click)="setTab('plans')">
              Floor plans <span>{{ shown('plans').length }}</span></button>
          }
        </div>
        <fh-info id="gallery" />
        @if (list().length) { <button type="button" class="fh-gal-fs" title="Full screen" (click)="openViewer(tab(), index())">⛶</button> }
      </header>
      @if (list().length) {
        @if (!folded()) {
        <div class="fh-gal-main" [class.plan]="tab() === 'plans'" [class.still]="band()">
          @if (card(list()[index()]); as c) {
            <a class="fh-gal-pdf" [href]="list()[index()]" target="_blank" rel="noopener">{{ c.label }} ↗<small>{{ c.sub }}</small></a>
          } @else {
          @if (tab() === 'plans') {
            <img class="fh-gal-pimg" [src]="src(list()[index()])" decoding="async" [alt]="'Floor plan ' + (index() + 1)" draggable="false"
              [class.zoomed]="pzoom() > 1" [class.panning]="panning()"
              [style.transform]="'translate(' + ppan().x + 'px, ' + ppan().y + 'px) scale(' + pzoom() + ')'"
              (click)="band() || pzoom() > 1 || openViewer(tab(), index())" (error)="broken(list()[index()])"
              (dblclick)="setPZoom(pzoom() > 1 ? 1 : 2.5)" (wheel)="pwheel($event)" (pointerdown)="panStart($event, true)"
              (pointermove)="panMove($event)" (pointerup)="panEnd($event)" (pointercancel)="panEnd($event)" />
            <div class="fh-gal-pzoom" (click)="$event.stopPropagation()">
              <button type="button" aria-label="Zoom out" (click)="setPZoom(pzoom() - 0.25)">−</button>
              <input type="range" [min]="1" [max]="maxZoom" step="0.05" [value]="pzoom()" aria-label="Zoom the floor plan"
                (input)="setPZoom(+$any($event.target).value)" />
              <button type="button" aria-label="Zoom in" (click)="setPZoom(pzoom() + 0.25)">+</button>
              <button type="button" class="pct" title="Back to 100 %" (click)="setPZoom(1)">{{ ppct() }} %</button>
            </div>
          } @else {
          <img [src]="src(list()[index()])" decoding="async" [alt]="'Photo ' + (index() + 1)"
            (click)="band() || openViewer(tab(), index())" (error)="broken(list()[index()])" />
          }
            @if (tab() === 'plans' && meta(list()[index()])?.kind === 'pdf') {
              <a class="fh-gal-orig" [href]="list()[index()]" target="_blank" rel="noopener" title="The original PDF">PDF ↗</a>
            }
          }
          @if (list().length > 1) {
            <button type="button" class="fh-gal-nav prev" aria-label="Previous" (click)="step(-1)">‹</button>
            <button type="button" class="fh-gal-nav next" aria-label="Next" (click)="step(1)">›</button>
          }
          <span class="fh-gal-count">{{ index() + 1 }} / {{ list().length }}</span>
        </div>
        }
        @if (folded() || list().length > 1) {
          <div class="fh-gal-thumbs" [class.band]="folded()">
            @for (u of list(); track u; let i = $index) {
              <button type="button" class="fh-gal-thumb" [class.active]="!folded() && i === index()" (click)="index.set(i); folded.set(false)"
                [attr.aria-label]="'Show ' + (i + 1)">
                @if (card(u); as c) { <span class="fh-gal-pdf-thumb">{{ c.label === 'Interactive floor plan' ? 'VIEW' : 'PDF' }}</span> }
                @else { <img [src]="src(u)" loading="lazy" decoding="async" alt="" (error)="broken(u)" /> }
              </button>
            }
          </div>
        }
      } @else {
        <div class="fh-gal-empty">No photos for this listing.</div>
      }
      @if (incomplete()) { <div class="fh-gal-hint">Gallery may be incomplete: it fills in at the next browser scan.</div> }
    </section>
  }

  @if (viewer()) {
    <div class="fh-gal-viewer" role="dialog" aria-modal="true" aria-label="Photo viewer" (click)="backdrop()"
      (pointerdown)="swipeStart($event)" (pointerup)="swipeEnd($event)">
      <div class="fh-gal-vbar" (click)="$event.stopPropagation()">
        <span>{{ viewer()!.tab === 'plans' ? 'Floor plan' : 'Photo' }} {{ viewer()!.i + 1 }} / {{ vlist().length }}</span>
        @if (link()) { <a [href]="link()" target="_blank" rel="noopener">Open on site ↗</a> }
        <button type="button" class="btn-close btn-close-white ms-auto" aria-label="Close" (click)="closeViewer()"></button>
      </div>
      <div class="fh-gal-vimg" [class.zoomed]="zoom() > 1" [class.panning]="panning()" (click)="$event.stopPropagation()"
        (dblclick)="toggleZoom()" (wheel)="wheel($event)" (pointerdown)="panStart($event)" (pointermove)="panMove($event)"
        (pointerup)="panEnd($event)" (pointercancel)="panEnd($event)">
        <img [src]="src(vlist()[viewer()!.i])" decoding="async" alt="" draggable="false"
          [style.transform]="'translate(' + pan().x + 'px, ' + pan().y + 'px) scale(' + zoom() + ')'" />
      </div>
      <div class="fh-gal-zoom" (click)="$event.stopPropagation()" (pointerdown)="$event.stopPropagation()"
        (pointerup)="$event.stopPropagation()">
        <button type="button" aria-label="Zoom out" (click)="zoomBy(-0.25)">−</button>
        <input type="range" [min]="1" [max]="maxZoom" step="0.05" [value]="zoom()" aria-label="Zoom"
          (input)="setZoom(+$any($event.target).value)" />
        <button type="button" aria-label="Zoom in" (click)="zoomBy(0.25)">+</button>
        <button type="button" class="pct" title="Back to 100 % (0)" (click)="setZoom(1)">{{ pct() }} %</button>
      </div>
      @if (vlist().length > 1) {
        <button type="button" class="fh-gal-vnav prev" aria-label="Previous" (click)="$event.stopPropagation(); vstep(-1)">‹</button>
        <button type="button" class="fh-gal-vnav next" aria-label="Next" (click)="$event.stopPropagation(); vstep(1)">›</button>
      }
      @for (u of neighbours(); track u) { <img class="fh-gal-preload" [src]="src(u)" alt="" aria-hidden="true" /> }
    </div>
  }`,
  styles: [`
    :host { display: block; }
    .fh-gal { border-radius: 10px; padding: 8px 10px 10px; margin-bottom: 1rem; border: 1px solid var(--bs-border-color);
      background: var(--fh-sub); box-shadow: 0 1px 3px rgba(0,0,0,.08); }
    :host-context([data-bs-theme='dark']) .fh-gal {
      background: linear-gradient(180deg, rgba(255,255,255,.04) 0%, transparent 45%, rgba(0,0,0,.1) 100%), linear-gradient(160deg, #2c2c33 0%, #222228 100%);
      border-color: #44444e; border-top-color: #55555f; box-shadow: inset 0 1px 0 rgba(255,255,255,.08), 0 2px 8px rgba(0,0,0,.35); }
    .fh-gal-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
    .fh-gal-tabs { display: flex; gap: 4px; }
    .fh-gal-tabs button { border: 1px solid var(--bs-border-color); background: transparent; color: var(--bs-secondary-color);
      border-radius: 999px; padding: 1px 10px; font-size: .78rem; font-weight: 600; letter-spacing: .04em; text-transform: uppercase; }
    .fh-gal-tabs button span { font-weight: 400; opacity: .8; margin-left: 2px; }
    .fh-gal-tabs button.active { color: var(--fh-on-accent); background: var(--fh-accent-fill); border-color: transparent; }
    :host-context([data-bs-theme='dark']) .fh-gal-tabs button.active { color: #1c1c22; text-shadow: 0 1px 0 rgba(255,255,255,.5); }
    .fh-gal-fs { margin-left: auto; border: 0; background: none; color: var(--bs-secondary-color); font-size: 1.05rem; }
    .fh-gal-head fh-info + .fh-gal-fs { margin-left: 4px; }
    .fh-gal-head fh-info { margin-left: auto; }
    .fh-gal-main { position: relative; border-radius: 8px; overflow: hidden; background: #111116; aspect-ratio: 16 / 10;
      box-shadow: inset 0 0 0 1px rgba(255,255,255,.06); }
    .fh-gal-main img { width: 100%; height: 100%; object-fit: cover; cursor: zoom-in; display: block; }
    .fh-gal-main.still img { cursor: default; }
    .fh-gal-fold { font-size: 1.15rem; width: 26px; height: 26px; justify-content: center; border-radius: 50%; }
    .fh-gal-fold::before { font-size: 1em; }
    .fh-gal-fold:hover { background: var(--fh-violet-soft); }
    .fh-gal-main.plan { background: #f4f4f6; } .fh-gal-main.plan img { object-fit: contain; }
    .fh-gal-pimg { transform-origin: center; transition: transform .08s ease-out; user-select: none; -webkit-user-drag: none; }
    .fh-gal-pimg.zoomed { cursor: grab; touch-action: none; } .fh-gal-pimg.panning { cursor: grabbing; transition: none; }
    .fh-gal-pzoom { position: absolute; bottom: 8px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 6px;
      padding: 3px 9px; border-radius: 999px; background: rgba(30,30,38,.82); border: 1px solid rgba(201,168,255,.6);
      box-shadow: 0 0 10px rgba(160,110,255,.4); color: #eee; z-index: 2; }
    .fh-gal-pzoom button { width: 22px; height: 22px; border-radius: 50%; border: 1px solid rgba(255,255,255,.3);
      background: rgba(60,60,72,.8); color: #fff; line-height: 1; font-size: .85rem; padding: 0; }
    .fh-gal-pzoom button.pct { width: auto; min-width: 46px; padding: 0 8px; border-radius: 999px; font-size: .7rem; font-weight: 600; }
    .fh-gal-pzoom input[type=range] { width: min(160px, 30vw); accent-color: #c9a8ff; }
    .fh-gal-nav { position: absolute; top: 50%; transform: translateY(-50%); width: 34px; height: 34px; border-radius: 50%;
      border: 1px solid rgba(255,255,255,.35); background: rgba(20,20,26,.55); color: #fff; font-size: 1.3rem; line-height: 1; }
    .fh-gal-nav.prev { left: 8px; } .fh-gal-nav.next { right: 8px; }
    .fh-gal-nav:hover { background: rgba(153,10,227,.75); }
    .fh-gal-count { position: absolute; right: 8px; bottom: 8px; padding: 1px 8px; border-radius: 999px; font-size: .75rem;
      color: #fff; background: rgba(20,20,26,.6); }
    .fh-gal-thumbs, .fh-gal-strip { display: flex; gap: 6px; margin-top: 8px; overflow-x: auto; padding-bottom: 2px; }
    .fh-gal-strip { margin-top: 6px; }
    .fh-gal-thumb { position: relative; flex: none; width: 72px; height: 50px; padding: 0; border-radius: 6px; overflow: hidden;
      border: 2px solid transparent; background: #1a1a20; }
    .fh-gal-strip .fh-gal-thumb { width: 33%; flex: 1; height: 64px; }
    .fh-gal-thumbs.band { margin-top: 0; padding-bottom: 4px; scrollbar-width: thin; }
    .fh-gal-thumbs.band .fh-gal-thumb { width: 148px; height: 100px; cursor: pointer; transition: transform .12s, border-color .12s; }
    .fh-gal-thumbs.band .fh-gal-thumb:hover { border-color: var(--fh-violet); transform: translateY(-1px); }
    .fh-gal-thumb img { width: 100%; height: 100%; object-fit: cover; display: block; }
    .fh-gal-thumb.active { border-color: var(--fh-violet); box-shadow: 0 0 0 1px rgba(255,255,255,.5); }
    .fh-gal-more { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; color: #fff;
      font-weight: 700; background: rgba(20,20,26,.6); }
    .fh-gal-empty { padding: 24px; text-align: center; color: var(--bs-secondary-color); font-size: .86rem; }
    .fh-gal-hint { margin-top: 6px; font-size: .78rem; color: var(--bs-secondary-color); }
    .fh-gal-viewer { position: fixed; inset: 0; z-index: 2200; background: rgba(8,8,12,.94); display: flex; flex-direction: column;
      touch-action: pan-y; }
    .fh-gal-vbar { display: flex; align-items: center; gap: 16px; padding: 10px 16px; color: #ddd; font-size: .86rem; }
    .fh-gal-vbar a { color: #c9a8ff; }
    .fh-gal-vimg { flex: 1; display: flex; align-items: center; justify-content: center; overflow: hidden; padding: 0 56px 24px; }
    .fh-gal-vimg img { max-width: 100%; max-height: 100%; object-fit: contain; cursor: zoom-in; transform-origin: center;
      transition: transform .08s ease-out; user-select: none; -webkit-user-drag: none; }
    .fh-gal-vimg.zoomed { touch-action: none; }
    .fh-gal-vimg.zoomed img { cursor: grab; }
    .fh-gal-vimg.panning img { cursor: grabbing; transition: none; }
    .fh-gal-zoom { position: absolute; bottom: 18px; left: 50%; transform: translateX(-50%); display: flex; align-items: center; gap: 8px;
      padding: 5px 12px; border-radius: 999px; background: rgba(30,30,38,.85); border: 1px solid rgba(201,168,255,.6);
      box-shadow: 0 0 14px rgba(160,110,255,.45); color: #eee; z-index: 2; }
    .fh-gal-zoom button { width: 28px; height: 28px; border-radius: 50%; border: 1px solid rgba(255,255,255,.3); background: rgba(60,60,72,.8);
      color: #fff; line-height: 1; font-size: 1rem; padding: 0; }
    .fh-gal-zoom button.pct { width: auto; min-width: 58px; padding: 0 10px; border-radius: 999px; font-size: .78rem; font-weight: 600; }
    .fh-gal-zoom input[type=range] { width: min(260px, 40vw); accent-color: #c9a8ff; }
    .fh-gal-vnav { position: absolute; top: 50%; transform: translateY(-50%); width: 44px; height: 44px; border-radius: 50%;
      border: 1px solid rgba(255,255,255,.3); background: rgba(40,40,48,.7); color: #fff; font-size: 1.6rem; line-height: 1; }
    .fh-gal-vnav.prev { left: 12px; } .fh-gal-vnav.next { right: 12px; }
    .fh-gal-preload { display: none; }
    .fh-gal-pdf { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 4px;
      font-weight: 600; color: #1c1c22; text-decoration: none; small { font-weight: 400; color: #555; } }
    .fh-gal-orig { position: absolute; top: 8px; right: 8px; padding: 2px 9px; border-radius: 999px; font-size: .72rem; font-weight: 700;
      color: #fff; background: rgba(28,28,34,.72); border: 1px solid rgba(255,255,255,.35); text-decoration: none; }
    .fh-gal-pdf-thumb { display: flex; align-items: center; justify-content: center; height: 100%; color: #ddd; font-size: .72rem; font-weight: 700; }
  `],
})
export class GalleryComponent {
  readonly photos = input<string[]>([]);
  readonly plans = input<string[]>([]);
  /** Kind and cached preview of each plan (attributes.floorplans); without it, a URL ending in .pdf is a PDF. */
  readonly plansMeta = input<FloorPlanMeta[] | null | undefined>(null);
  readonly compact = input(false);
  /** Foldable (listing page): starts folded to a band of thumbnails; only ⛶ opens the full-screen viewer. */
  readonly band = input(false);
  /** Folded to the thumbnail band (band mode only). */
  protected folded = linkedSignal(() => this.band());
  /** The ad's page, linked from the viewer. */
  readonly link = input<string | null | undefined>(null);
  readonly incomplete = input(false);

  protected tab = signal<Tab>('photos');
  protected index = signal(0);
  protected viewer = signal<{ tab: Tab; i: number } | null>(null);
  /** The viewer's zoom (1 = the image fitted to the screen) and the image's offset while zoomed, in px. */
  protected zoom = signal(1);
  protected pan = signal({ x: 0, y: 0 });
  protected readonly maxZoom = 5;
  /** The same zoom for the floor plan preview on the page (not the full-screen viewer). */
  protected pzoom = signal(1);
  protected ppan = signal({ x: 0, y: 0 });
  protected ppct = computed(() => Math.round(this.pzoom() * 100));
  private dragPreview = false;
  protected pct = computed(() => Math.round(this.zoom() * 100));
  protected panning = signal(false);
  private drag: { x: number; y: number; px: number; py: number } | null = null;
  private failed = signal<Set<string>>(new Set());
  /** Plan images that failed to load: shown as their link card, since the link may still open in a new tab. */
  private planFailed = signal<Set<string>>(new Set());
  private metaByUrl = computed(() => new Map((this.plansMeta() ?? []).map((m) => [m.url, m])));
  private x0: number | null = null;
  private swiped = false;

  /** Photos without the images that failed to load (ad removed, URL gone); plans are always listed. */
  protected shown = (t: Tab) => (t === 'photos' ? this.photos().filter((u) => !this.failed().has(u)) : this.plans());
  protected list = computed(() => this.shown(this.tab()));
  protected all = computed(() => this.shown('photos'));
  protected vlist = computed(() => { const v = this.viewer(); return v ? this.shown(v.tab) : []; });
  protected neighbours = computed(() => {
    const v = this.viewer(), l = this.vlist();
    return v && l.length > 1 ? [l[(v.i + 1) % l.length], l[(v.i - 1 + l.length) % l.length]] : [];
  });

  constructor() {
    // a new listing (other photo list) starts at the first photo
    effect(() => { this.photos(); this.plans(); untracked(() => { this.index.set(0); this.tab.set('photos'); this.failed.set(new Set()); this.planFailed.set(new Set()); }); });
  }

  /** Some sites publish floor plans as PDF documents: without a cached preview, shown as a link, not an image. */
  protected isPdf(u: string | undefined): boolean { return !!u && /\.pdf($|\?)/i.test(u); }
  protected meta(u: string | undefined): FloorPlanMeta | undefined { return u ? this.metaByUrl().get(u) : undefined; }
  /** The image to show for a URL: a PDF plan's cached first page, else the URL itself. */
  protected src(u: string): string {
    const m = this.meta(u);
    return m?.kind === 'pdf' && m.preview ? `/api/floorplans/${m.preview}.png` : u;
  }
  /** A link card instead of an image: interactive viewer pages, PDFs without a preview, plan images that failed. */
  protected card(u: string | undefined): PlanCard | null {
    if (!u) return null;
    const m = this.meta(u);
    if (m?.kind === 'viewer') return { label: 'Interactive floor plan', sub: 'opens the site\'s viewer in a new tab' };
    if (m ? m.kind === 'pdf' && !m.preview : this.isPdf(u)) return { label: 'PDF floor plan', sub: 'opens in a new tab' };
    if (this.planFailed().has(u)) return { label: 'Floor plan', sub: 'the image did not load: open it on the site' };
    return null;
  }
  protected setTab(t: Tab): void { this.tab.set(t); this.index.set(0); this.setPZoom(1); }
  protected step(d: number): void { const n = this.list().length; if (n) { this.index.set((this.index() + d + n) % n); this.setPZoom(1); } }
  protected broken(u: string): void {
    if (this.plans().includes(u) && !this.photos().includes(u)) { this.planFailed.update((s) => new Set(s).add(u)); return; }
    if (this.failed().has(u)) return;
    this.failed.update((s) => new Set(s).add(u));
    this.index.set(Math.min(this.index(), Math.max(0, this.list().length - 1)));
  }

  openViewer(tab: Tab, i: number): void {
    const u = this.shown(tab)[i];
    if (this.card(u)) { window.open(u, '_blank', 'noopener'); return; }
    this.setZoom(1);
    this.viewer.set({ tab, i });
  }
  protected closeViewer(): void { this.viewer.set(null); }
  /** A click on the dark backdrop closes the viewer, unless it ends a swipe. */
  protected backdrop(): void { if (this.swiped) this.swiped = false; else this.closeViewer(); }
  protected vstep(d: number): void {
    const v = this.viewer(), n = this.vlist().length;
    if (v && n) { this.setZoom(1); this.viewer.set({ ...v, i: (v.i + d + n) % n }); }
  }
  protected swipeStart(e: PointerEvent): void { this.x0 = e.clientX; }
  protected swipeEnd(e: PointerEvent): void {
    if (this.x0 == null) return;
    const dx = e.clientX - this.x0;
    this.x0 = null;
    this.swiped = Math.abs(dx) > 50;
    if (this.swiped && this.zoom() <= 1) this.vstep(dx < 0 ? 1 : -1);
  }

  /** Zoom between 100 % and maxZoom; back at 100 % the image is centred again. */
  protected setZoom(z: number): void {
    const v = Math.min(this.maxZoom, Math.max(1, Math.round(z * 100) / 100));
    this.zoom.set(v);
    this.pan.set(v === 1 ? { x: 0, y: 0 } : this.clamp(this.pan(), v));
  }
  protected zoomBy(d: number): void { this.setZoom(this.zoom() + d); }
  protected toggleZoom(): void { this.setZoom(this.zoom() > 1 ? 1 : 2.5); }
  /** Mouse wheel and trackpad pinch zoom the image. */
  protected wheel(e: WheelEvent): void {
    e.preventDefault();
    this.setZoom(this.zoom() * Math.exp(-e.deltaY * (e.ctrlKey ? 0.01 : 0.0015)));
  }
  protected setPZoom(z: number): void {
    const v = Math.min(this.maxZoom, Math.max(1, Math.round(z * 100) / 100));
    this.pzoom.set(v);
    this.ppan.set(v === 1 ? { x: 0, y: 0 } : this.clamp(this.ppan(), v, '.fh-gal-pimg'));
  }
  /** On the page the plain wheel keeps scrolling: only a trackpad pinch (or Ctrl + wheel) zooms the preview. */
  protected pwheel(e: WheelEvent): void {
    if (!e.ctrlKey) return;
    e.preventDefault();
    this.setPZoom(this.pzoom() * Math.exp(-e.deltaY * 0.01));
  }
  /** While zoomed, dragging moves the image (and does not swipe to the next one); `preview`: the plan on the page. */
  protected panStart(e: PointerEvent, preview = false): void {
    if ((preview ? this.pzoom() : this.zoom()) <= 1) return;
    e.stopPropagation();
    this.dragPreview = preview;
    const p = preview ? this.ppan() : this.pan();
    this.drag = { x: e.clientX, y: e.clientY, px: p.x, py: p.y };
    this.panning.set(true);
    (e.currentTarget as HTMLElement).setPointerCapture?.(e.pointerId);
  }
  protected panMove(e: PointerEvent): void {
    if (!this.drag) return;
    const p = { x: this.drag.px + e.clientX - this.drag.x, y: this.drag.py + e.clientY - this.drag.y };
    if (this.dragPreview) this.ppan.set(this.clamp(p, this.pzoom(), '.fh-gal-pimg'));
    else this.pan.set(this.clamp(p, this.zoom()));
  }
  protected panEnd(e: PointerEvent): void {
    if (!this.drag) return;
    e.stopPropagation();
    this.drag = null;
    this.panning.set(false);
  }
  /** Keep the zoomed image covering its box: the offset is at most half of what the zoom adds on each side. */
  private clamp(p: { x: number; y: number }, z: number, sel = '.fh-gal-vimg img'): { x: number; y: number } {
    const img = document.querySelector<HTMLImageElement>(sel);
    const w = img?.offsetWidth ?? 0, h = img?.offsetHeight ?? 0;
    const mx = ((z - 1) * w) / 2, my = ((z - 1) * h) / 2;
    return { x: Math.max(-mx, Math.min(mx, p.x)), y: Math.max(-my, Math.min(my, p.y)) };
  }

  @HostListener('document:keydown', ['$event'])
  onKey(e: KeyboardEvent): void {
    if (!this.viewer()) return;
    if (e.key === 'Escape') this.closeViewer();
    else if (e.key === 'ArrowRight') this.vstep(1);
    else if (e.key === 'ArrowLeft') this.vstep(-1);
    else if (e.key === '+' || e.key === '=') this.zoomBy(0.25);
    else if (e.key === '-') this.zoomBy(-0.25);
    else if (e.key === '0') this.setZoom(1);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }
}
