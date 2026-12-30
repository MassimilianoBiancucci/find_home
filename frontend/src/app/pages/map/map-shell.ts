import { Component, DestroyRef, ElementRef, afterNextRender, effect, inject, signal, untracked, viewChild } from '@angular/core';
import { Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { forkJoin } from 'rxjs';
import type { Map as MlMap, StyleSpecification } from 'maplibre-gl';
import { ApiService, apiError } from '../../services/api.service';
import { ThemeService } from '../../services/theme.service';
import { HouseMark, blipExpr, installBadge, installBlip, installHouse, installObject, installPin } from '../../components/map-icons';
import { STATUS_TONE } from '../../components/status-badge';
import { applyDarkWater } from './dark-style';
import { MapLib, MapStateService } from './map-state.service';
import { PoiLayersService } from './poi-layers.service';
import { TransitLayersService } from './transit-layers.service';
import { ConnectivityService } from './connectivity.service';
import { ContextMenuService, MenuPlace } from './context-menu.service';
import { openInGoogleMaps } from '../../components/google-maps';
import { MapContextMenu } from './map-context-menu';
import { LayersDrawer } from './layers-drawer';
import { spreadHomes } from './spread-homes';

const BLANK: StyleSpecification = { version: 8, sources: {}, layers: [{ id: 'bg', type: 'background', paint: { 'background-color': '#2a2a30' } }] };

/**
 * Map page: one MapLibre instance (MapStateService) shared by the modes under /map (child routes).
 * The shell owns the base layers (listings, your points, 3D buildings) and their Layers drawer at the bottom of the map,
 * and swaps the base style with the colour mode.
 * The map provider sits behind this page only, so a Google adapter can replace it later (guide/documentation/google-apis.md).
 */
/**
 * A house's size by its score: the best homes big, the weakest very small, steeper in the middle so the differences
 * show (scores run about 0.3–0.9: 0.2× at 0.3, 0.45× at 0.5, 0.95× at 0.7, 1.6× at 0.9; unscored 0.6×).
 * Scales both the house and its light.
 */
const SCORE_SIZE = ['case', ['==', ['get', 'score'], null], 0.6,
  ['interpolate', ['linear'], ['to-number', ['get', 'score'], 0], 0.3, 0.2, 0.5, 0.45, 0.7, 0.95, 0.9, 1.6]];
/** The light's radius by zoom and score, times `k` (the pulse): it reaches all round the house. */
const haloRadius = (k: number) => ['interpolate', ['linear'], ['zoom'],
  9, ['*', 17 * k, SCORE_SIZE], 13, ['*', 23 * k, SCORE_SIZE], 16, ['*', 31 * k, SCORE_SIZE]];

/**
 * The houses' light breathes: the halo grows and fades on a slow 2.8 s cycle, redrawn about 12 times a second and only
 * while the tab is visible; none under prefers-reduced-motion. Returns the stop function.
 */
export function pulseHalo(map: MlMap, layer = 'listings-halo'): () => void {
  if (typeof window === 'undefined' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return () => undefined;
  let raf = 0, last = 0;
  const tick = (t: number) => {
    raf = requestAnimationFrame(tick);
    if (t - last < 80 || document.hidden || !map.getLayer(layer)) return;
    last = t;
    const w = (1 - Math.cos((t / 2800) * Math.PI * 2)) / 2;          // 0 → 1 → 0
    map.setPaintProperty(layer, 'circle-radius', haloRadius(0.85 + 0.45 * w) as any);
    map.setPaintProperty(layer, 'circle-opacity', 0.78 - 0.33 * w);
  };
  raf = requestAnimationFrame(tick);
  return () => cancelAnimationFrame(raf);
}

/** A listing that no hard filter rejects (drawn as a house; the rejected ones are red dots). */
const SCORED = ['==', ['coalesce', ['length', ['coalesce', ['get', 'rejected_by'], ['literal', []]]], 0], 0];

/** Only the homes still to look at glow: status "new" (until you change it) and the ad still open. */
const GLOWS = ['all', ['==', ['get', 'status'], 'new'], ['!=', ['get', 'ad_open'], false]];

/** The listing layers' filters, leaving out the focused home (the zone view draws it itself). */
export function listingFilters(focus: string | null): Record<string, unknown> {
  const notFocus = focus ? [['!=', ['get', 'short_id'], focus]] : [];
  const all = (...f: unknown[]) => (f.length + notFocus.length > 1 ? ['all', ...f, ...notFocus] : f[0]);
  return { 'listings-halo': all(SCORED, GLOWS), listings: all(SCORED), 'listings-badge': all(SCORED, HAS_BADGE),
    'listings-rejected': all(['!', SCORED]) };
}

/** A listing's score colour on the map (the same steps as its house icon). */
const SCORE_COLOUR = ['case', ['==', ['get', 'score'], null], '#888888',
  ['step', ['to-number', ['get', 'score'], 0], '#e53e3e', 0.5, '#d69e2e', 0.75, '#1f9d55']];

/** The symbol in each status's badge (a status not listed: a tick). */
export const STATUS_MARK: Record<string, HouseMark> = {
  shortlisted: 'check', contacted: 'mail', viewing: 'eye', applied: 'form', on_hold: 'pause', bidding: 'up',
  assigned_elsewhere: 'x', rejected: 'x', archived: 'x',
};
/** The badge image key of a status (`<hex>:<mark>`): the status colour and its symbol; '' while new (no badge). */
export function statusBadgeKey(status: string): string {
  if (status === 'new') return '';
  return `${(STATUS_TONE[status] ?? '#8a8aa0').replace('#', '').toLowerCase()}:${STATUS_MARK[status] ?? 'check'}`;
}
/** A listing's house image: its score colour (as SCORE_COLOUR). */
export const HOUSE_IMAGE = ['case', ['==', ['get', 'score'], null], 'house:888888',
  ['step', ['to-number', ['get', 'score'], 0], 'house:e53e3e', 0.5, 'house:d69e2e', 0.75, 'house:1f9d55']];
/** A home you have dealt with (any status but new) wears a status badge. */
const HAS_BADGE = ['!=', ['coalesce', ['get', 'status'], 'new'], 'new'];
/** A listing's badge image (installBadge in map-icons.ts). */
export const BADGE_IMAGE = ['concat', 'badge:', ['match', ['coalesce', ['get', 'status'], 'new'],
  ...Object.keys(STATUS_TONE).flatMap((st) => [st, statusBadgeKey(st)]), statusBadgeKey('other')]];
/** The house's size factor by zoom (its icon-size is this times SCORE_SIZE) and the badge's own size by zoom. */
const HOUSE_ZOOM: [number, number][] = [[9, 0.85], [13, 1.1], [16, 1.4]];
const BADGE_ZOOM: Record<number, number> = { 9: 0.75, 13: 0.9, 16: 1.05 };   // 22.5, 27, 31.5 css px
export const BADGE_SIZE = ['interpolate', ['linear'], ['zoom'], ...HOUSE_ZOOM.flatMap(([z]) => [z, BADGE_ZOOM[z]])];
/** SCORE_SIZE's stops (score → size factor) and its value for an unscored home. */
const SIZE_STOPS: [number, number][] = [[0.3, 0.2], [0.5, 0.45], [0.7, 0.95], [0.9, 1.6]];
const SIZE_UNSCORED = 0.6;
/**
 * Where the badge sits: on the house's top right corner, 9 css px right and up per unit of the house's icon-size (the
 * badge's spot on the house canvas), and at least 1.3 badge radii off the centre (the disc's radius is 12 badge pixels),
 * so a house smaller than its badge still shows beside it. icon-offset counts in the badge's own pixels: each offset is
 * divided by the badge's size. Exact at the stops, linear between.
 */
export function badgeOffset(zoomFactor: number, badgeSize: number, sizeFactor: number): [number, number] {
  const px = Math.max(9 * zoomFactor * sizeFactor / badgeSize, 1.3 * 12);
  return [Math.round(px * 100) / 100, -Math.round(px * 100) / 100];
}
export const BADGE_OFFSET = ['interpolate', ['linear'], ['zoom'], ...HOUSE_ZOOM.flatMap(([z, k]) => [z,
  ['case', ['==', ['get', 'score'], null], ['literal', badgeOffset(k, BADGE_ZOOM[z], SIZE_UNSCORED)],
    ['interpolate', ['linear'], ['to-number', ['get', 'score'], 0],
      ...SIZE_STOPS.flatMap(([sc, f]) => [sc, ['literal', badgeOffset(k, BADGE_ZOOM[z], f)]])]]])];

@Component({
  selector: 'fh-map-shell',
  imports: [RouterOutlet, RouterLink, RouterLinkActive, MapContextMenu, LayersDrawer],
  template: `
  <div class="fh-map-shell">
    <div class="fh-map-bar">
      <div class="fh-modes">
        <a routerLink="explore" routerLinkActive="on">Explore</a>
        <a routerLink="area" routerLinkActive="on">Area</a>
        <a routerLink="connectivity" routerLinkActive="on">Connectivity</a>
        <a routerLink="zone" routerLinkActive="on">Zone</a>
      </div>
      <button class="btn btn-sm btn-outline-secondary" (click)="toggle3d()">{{ tilted() ? '2D' : '3D tilt' }}</button>
      @if (missing().length) { <span class="small text-warning" title="Set an address or coords in Locations">no coords: {{ missing().join(', ') }}</span> }
      @if (error()) { <span class="small text-danger">{{ error() }}</span> }
    </div>
    <div class="fh-map-col">
    <div class="fh-map-wrap">
      <div #mapEl class="fh-map"></div>
      <fh-map-context-menu />
      @if (conn.hover(); as h) {
        <div class="fh-hover">
          <b>{{ h.name }}</b>@if (h.estimate) {<sup title="straight-line estimate">~</sup>}
          @for (v of h.values; track v.label) { <span>{{ v.label }} {{ v.minutes == null ? '–' : v.minutes + '′' }}</span> }
          @if (h.weighted != null) { <span class="w">mix {{ h.weighted }}′</span> }
        </div>
      }
    </div>
    <fh-layers-drawer />
    </div>
    <router-outlet />
  </div>`,
  styles: [`
    .fh-map-shell { display: flex; flex-direction: column; height: calc(100vh - 32px); gap: 8px; }
    .fh-map-bar { display: flex; align-items: center; gap: 12px; flex-wrap: wrap; }
    .fh-modes { display: inline-flex; border: 1px solid var(--bs-border-color); border-radius: 999px; padding: 2px; background: var(--fh-sub);
      a { padding: 3px 14px; border-radius: 999px; text-decoration: none; color: var(--bs-secondary-color); font-size: .85rem; font-weight: 500;
        &.on { background: var(--fh-accent-fill); color: var(--fh-on-accent); box-shadow: 0 0 0 1px var(--fh-violet); } } }
    .fh-map-col { flex: 1; min-height: 320px; display: flex; flex-direction: column; }
    .fh-map-wrap { flex: 1; min-height: 200px; position: relative; display: flex; }
    .fh-map { flex: 1; min-height: 200px; border-radius: 8px; border: 1px solid var(--bs-border-color); overflow: hidden; }
    .fh-hover { position: absolute; left: 10px; top: 10px; z-index: 2; display: flex; flex-wrap: wrap; gap: 4px 10px; max-width: 70%;
      padding: 5px 10px; border-radius: 8px; font-size: .8rem; background: rgba(20, 20, 24, .86); color: #f2f2f7;
      border: 1px solid rgba(192, 132, 252, .5); box-shadow: 0 4px 14px rgba(0, 0, 0, .4); pointer-events: none;
      .w { color: #d8b4fe; font-weight: 600; } }
  `],
})
export class MapShell {
  private api = inject(ApiService);
  private theme = inject(ThemeService);
  protected state = inject(MapStateService);
  private poiLayers = inject(PoiLayersService);
  private transit = inject(TransitLayersService);
  protected conn = inject(ConnectivityService);
  private menu = inject(ContextMenuService);
  private router = inject(Router);
  private el = viewChild.required<ElementRef<HTMLDivElement>>('mapEl');
  protected tilted = signal(false);
  protected error = signal('');
  protected missing = signal<string[]>([]);
  private styleFailed = false;

  constructor() {
    const destroy = inject(DestroyRef);
    afterNextRender(() => void this.init(destroy));
    this.menu.register(destroy, [
      { id: 'gmaps', order: 4, visible: (c) => !!c.place, label: () => 'Open in Google Maps ↗',
        run: (c) => openInGoogleMaps(c.place!.lat, c.place!.lon, c.place!.name) },
      { id: 'candidate', order: 5, visible: (c) => !!c.listing,
        label: (c) => `Open candidate page: ${c.listing!.short_id}${c.listing!.area ? ' · ' + c.listing!.area : ''}`,
        run: (c) => void this.router.navigate(['/candidates', c.listing!.short_id]) },
      { id: 'zone-view', order: 20, label: (c) => (c.zone ? `Open zone view: ${c.zone.name}` : 'Open zone view'),
        enabled: (c) => !!c.zone, run: (c) => void this.router.navigate(['/map/zone', c.zone!.id]) },
    ]);
    effect(() => {
      const mode = this.theme.theme();
      untracked(() => this.applyStyle(mode));
    });
    // the zone view's focused home is drawn by its own layers: the listing markers leave it out
    effect(() => {
      const focus = this.state.focusListing(), map = this.state.map();
      this.state.styleReady();
      if (!map) return;
      untracked(() => {
        for (const [id, f] of Object.entries(listingFilters(focus))) if (map.getLayer(id)) map.setFilter(id, f as any);
      });
    });
  }

  /**
   * Fits the map to its box and draws it in the same frame, so it never flashes blank while the box animates. While
   * the Layers sheet moves, the map keeps its bottom edge: what sat just above the old edge stays there, the content
   * slides with the sheet.
   */
  private resize(map: MlMap): void {
    const canvas = map.getCanvas(), oldH = canvas.clientHeight, w = canvas.clientWidth;
    const newH = this.el().nativeElement.clientHeight;
    const anchor = performance.now() < this.state.anchorBottomUntil && oldH > 0 && newH > 0 && oldH !== newH;
    const centre = anchor ? map.unproject([w / 2, oldH - newH / 2]) : null;
    map.resize();
    if (centre) map.jumpTo({ center: centre });
    map.redraw();
  }

  private styleUrl(mode: string): string | undefined {
    const s = this.state.settings();
    return s ? (mode === 'dark' && s.style_url_dark ? s.style_url_dark : s.style_url) : undefined;
  }

  private applyStyle(mode: string): void {
    const map = this.state.map();
    const url = this.styleUrl(mode);
    if (map && url && !this.styleFailed) {
      this.state.styleChanging();
      map.setStyle(url, { diff: false });
    }
  }

  private async init(destroy: DestroyRef): Promise<void> {
    const mod: any = await import('maplibre-gl');
    const ml: MapLib = mod.default ?? mod;   // CommonJS module: default export in ESM builds
    forkJoin({ s: this.api.mapSettings(), pts: this.api.mapPoints(), lst: this.api.mapListings() }).subscribe({
      next: ({ s, pts, lst }) => {
        this.state.settings.set(s);
        this.missing.set(pts.features.filter((f) => !f.geometry).map((f) => String(f.properties?.['id'])));
        const map = new ml.Map({
          container: this.el().nativeElement, style: this.styleUrl(this.theme.theme())!,
          center: [s.center[1], s.center[0]], zoom: s.zoom, attributionControl: { customAttribution: s.attribution },
        });
        this.state.attach(ml, map);
        destroy.onDestroy(() => { this.state.detach(); map.remove(); });
        map.addControl(new ml.NavigationControl({ visualizePitch: true }), 'top-right');
        map.addControl(new ml.ScaleControl({ unit: 'metric' }), 'bottom-left');
        new ResizeObserver(() => this.resize(map)).observe(this.el().nativeElement);
        map.on('error', () => {
          if (this.state.ready() || this.styleFailed) return;
          this.styleFailed = true;
          this.error.set('Map style could not be loaded (offline or blocked): blank background. Check map.style_url in config/providers.yaml.');
          map.setStyle(BLANK);
        });
        map.on('style.load', () => {
          if (this.theme.theme() === 'dark') applyDarkWater(map);
          this.state.reapply();
        });
        map.on('styleimagemissing', (e) => { installBlip(map, e.id); installPin(map, e.id); installObject(map, e.id); installHouse(map, e.id); installBadge(map, e.id); });
        map.on('contextmenu', (e) => {
          e.preventDefault();
          const { lat, lng } = e.lngLat;
          this.menu.open({ lat, lon: lng, x: e.point.x, y: e.point.y, zone: null, listing: listingAt(map, e.point), place: placeAt(map, e.point) });
          this.api.zoneAt(lat, lng).subscribe({ next: (r) => this.menu.setZone(r.zone), error: () => undefined });
        });
        map.on('movestart', () => this.menu.close());
        this.addBaseLayers(map, pts, lst);
        const stop = pulseHalo(map);
        destroy.onDestroy(stop);
        this.poiLayers.install();
        this.transit.install();
        this.conn.installTint();
      },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  private addBaseLayers(map: MlMap, pts: any, lst: any): void {
    const scored = SCORED;
    this.state.addGroup({
      id: 'buildings-3d',
      layers: (style) => {
        const src = Object.entries(style.sources ?? {}).find(([, s]) => (s as any).type === 'vector')?.[0];
        return src ? [{
          id: 'fh-3d-buildings', source: src, 'source-layer': 'building', type: 'fill-extrusion', minzoom: 14,
          layout: { visibility: this.tilted() ? 'visible' : 'none' },
          paint: { 'fill-extrusion-color': '#8a8a9a', 'fill-extrusion-opacity': 0.55,
            'fill-extrusion-height': ['coalesce', ['get', 'render_height'], 10], 'fill-extrusion-base': ['coalesce', ['get', 'render_min_height'], 0] },
        } as any] : [];
      },
    });
    this.state.addGroup({
      id: 'listings',
      sources: { listings: { type: 'geojson', data: spreadHomes(lst) as any } },
      layers: [
        // a soft light in the score colour under each house still to look at (status new, ad open), slowly pulsing
        // (pulseHalo): visible on any base map or tint
        { id: 'listings-halo', type: 'circle', source: 'listings', filter: listingFilters(null)['listings-halo'] as any,
          paint: { 'circle-color': SCORE_COLOUR, 'circle-radius': haloRadius(1), 'circle-opacity': 0.65, 'circle-blur': 0.6,
            'circle-pitch-alignment': 'map' } },
        { id: 'listings', type: 'symbol', source: 'listings', filter: scored as any,
          layout: { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-anchor': 'center',
            'icon-size': ['interpolate', ['linear'], ['zoom'], 9, ['*', 0.85, SCORE_SIZE], 13, ['*', 1.1, SCORE_SIZE],
              16, ['*', 1.4, SCORE_SIZE]],
            'symbol-sort-key': ['coalesce', ['to-number', ['get', 'score']], 0],     // the best homes drawn on top
            'icon-image': HOUSE_IMAGE },      // the score colour
          // a home you set to rejected is faded: still there, clearly put away (Explore hides them by default)
          paint: { 'icon-opacity': ['case', ['==', ['get', 'status'], 'rejected'], 0.35, 1] },
        } as any,
        // a home you dealt with: its status badge on the house's top right corner, sized by the zoom only
        { id: 'listings-badge', type: 'symbol', source: 'listings', filter: listingFilters(null)['listings-badge'] as any,
          layout: { 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'icon-anchor': 'center',
            'icon-image': BADGE_IMAGE, 'icon-size': BADGE_SIZE, 'icon-offset': BADGE_OFFSET,
            'symbol-sort-key': ['coalesce', ['to-number', ['get', 'score']], 0] },
          paint: { 'icon-opacity': ['case', ['==', ['get', 'status'], 'rejected'], 0.35, 1] },
        } as any,
      ],
    });
    this.state.addGroup({
      id: 'listings-rejected', below: 'listings',        // the red dots under the houses
      layers: [{ id: 'listings-rejected', type: 'circle', source: 'listings', filter: ['!', scored] as any,
        paint: { 'circle-radius': ['interpolate', ['linear'], ['zoom'], 9, 4, 15, 7], 'circle-color': '#e53e3e', 'circle-opacity': 0.7,
          'circle-stroke-color': '#ffffff', 'circle-stroke-width': 1, 'circle-stroke-opacity': 0.8 } }],
    });
    if (this.state.visible()['listings-rejected'] === undefined) this.state.setVisible('listings-rejected', false);
    this.state.addGroup({
      id: 'points',
      sources: { points: { type: 'geojson', data: { ...pts, features: pts.features.filter((f: any) => f.geometry) } } },
      layers: (style) => [
        { id: 'points-mark', type: 'symbol', source: 'points',
          layout: { 'icon-image': blipExpr('pin', '#607d8b'), 'icon-size': 1.35, 'icon-allow-overlap': true, 'icon-ignore-placement': true } } as any,
        ...(style.glyphs ? [{ id: 'points-label', type: 'symbol', source: 'points',
          layout: { 'text-field': ['get', 'label'], 'text-font': ['Noto Sans Regular'], 'text-offset': [0, 1.4], 'text-size': 12, 'text-anchor': 'top' },
          paint: { 'text-color': '#fff', 'text-halo-color': '#101014', 'text-halo-width': 1.4 } } as any] : []),
      ],
    });
    const select = (kind: 'listing' | 'point') => (e: any) => {
      const f = e.features?.[0];
      if (!f) return;
      const [lon, lat] = f.geometry?.coordinates ?? [e.lngLat.lng, e.lngLat.lat];
      this.state.selection.set({ kind, props: { lat, lon, ...f.properties } });       // a spread home has its true position
    };
    map.on('click', 'listings', select('listing'));
    map.on('click', 'listings-halo', select('listing'));
    map.on('click', 'listings-rejected', select('listing'));
    map.on('click', 'listings-badge', select('listing'));
    map.on('click', 'points-mark', select('point'));
    for (const id of ['listings', 'listings-halo', 'listings-rejected', 'listings-badge', 'points-mark']) {
      map.on('mouseenter', id, () => (map.getCanvas().style.cursor = 'pointer'));
      map.on('mouseleave', id, () => (map.getCanvas().style.cursor = ''));
    }
  }

  protected toggle3d(): void {
    const on = !this.tilted();
    this.tilted.set(on);
    const map = this.state.map();
    map?.easeTo({ pitch: on ? 60 : 0, bearing: on ? -17 : 0 });
    if (map?.getLayer('fh-3d-buildings')) map.setLayoutProperty('fh-3d-buildings', 'visibility', on ? 'visible' : 'none');
  }
}

/** The home whose marker is under a point of the map (the house, its badge, its halo or a rejected dot), or null. */
export function listingAt(map: Pick<MlMap, 'getLayer' | 'queryRenderedFeatures'>, point: { x: number; y: number }): { short_id: string; area?: string | null } | null {
  const layers = ['listings-badge', 'listings', 'listings-halo', 'listings-rejected'].filter((id) => map.getLayer(id));
  if (!layers.length) return null;
  const p = map.queryRenderedFeatures([point.x, point.y], { layers })[0]?.properties;
  return p?.['short_id'] ? { short_id: String(p['short_id']), area: p['area'] ?? null } : null;
}

/** The service under a point of the map: a feature of a POI layer (`poi-<category>`, not its labels), or null. */
export function placeAt(map: Pick<MlMap, 'getStyle' | 'queryRenderedFeatures'>, point: { x: number; y: number }): MenuPlace | null {
  const layers = (map.getStyle()?.layers ?? []).map((l) => l.id).filter((id) => id.startsWith('poi-') && !id.endsWith('-label'));
  if (!layers.length) return null;
  const f = map.queryRenderedFeatures([point.x, point.y], { layers })[0];
  const [lon, lat] = (f?.geometry as { coordinates?: number[] } | undefined)?.coordinates ?? [];
  if (!f || lon == null || lat == null) return null;
  const p = f.properties ?? {};
  return { name: p['name'] || p['brand'] || null, kind: p['category_label'] || p['category'] || String(f.layer?.id ?? '').slice(4) || null, lat, lon };
}
