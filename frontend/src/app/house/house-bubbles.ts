import { Component, computed, effect, inject, input, linkedSignal, signal, untracked } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { ExplainInline } from '../components/explain';
import { LegBadge } from '../components/leg-badge';
import { InfoButton } from '../components/info';
import { toneColor, walkTone } from '../format';
import { Derivation } from '../help';
import { HouseLocation, HouseScores, HouseTrip, IndexKey, TransitResult } from '../models';
import { setColour } from '../set-colours';
import { walkOnly } from '../pages/map/house-layer.service';
import { HouseTravelStore, TransitWhich } from './house-travel.store';
import { RouteDetail } from './route-detail';

const INDEX_LABELS: Record<IndexKey, string> = { transport: 'Transport', services: 'Services', combined: 'Combined' };
const STOP_SETS = new Set(['rail', 'bus']);

const DEFAULT_ORDER = ['grocery', 'pharmacy', 'gym', 'park', 'vet', 'rail', 'bus'];

/** The sets shown in both bubbles: the payload's order (zone.yaml house.sets), services first, then stops. */
function setOrder(loc: HouseLocation): string[] {
  const keys = loc.sets?.length ? loc.sets
    : [...DEFAULT_ORDER.filter((k) => k in loc.walks), ...Object.keys(loc.walks).filter((k) => !DEFAULT_ORDER.includes(k))];
  return [...keys.filter((k) => !STOP_SETS.has(k)), ...keys.filter((k) => STOP_SETS.has(k))];
}

/** The home transport derivation for the dialog: access and reach, then one row per point of the reach. */
export function houseTransportDerivation(s: HouseScores): Derivation {
  return { ...s.derivation, rows: [...s.derivation.rows,
    ...s.reach_rows.map((r) => ({ name: `· ${r.name}${r.estimate ? ' (estimate)' : ''}`, input: r.input, score: r.score, weight: r.weight, sub: true }))] };
}

/** 0-100 index → colour (same ramp idea as the zone tiles: red, amber, green). */
export function indexColour(v: number | null | undefined): string {
  if (v == null) return 'var(--fh-muted)';
  return v >= 70 ? 'var(--fh-good)' : v >= 45 ? 'var(--fh-mid)' : 'var(--fh-bad)';
}

/** "This home": the house's own scores and walks from its exact address. */
@Component({
  selector: 'fh-house-home',
  imports: [InfoButton, ExplainInline, DecimalPipe],
  template: `
  @let l = loc();
  <section class="fh-hcard fh-hcard-main">
    <header><h2>This home</h2><span class="fh-hsub">from the exact address</span><fh-info id="house.home" /></header>
    <div class="fh-hscores">
      @for (k of keys; track k) {
        @let v = value(k); @let est = k !== 'services' && !!l.scores?.estimated;
        <div class="fh-hscore" [style.--c]="colour(v)">
          @if (est) { <i class="fh-est-dot" [title]="estTitle()"></i> }
          <div class="fh-hscore-v">{{ v == null ? '–' : (v | number: '1.0-0') }}</div>
          <div class="fh-hscore-l">{{ label(k) }} <fh-info [id]="'house.' + k" [derivation]="derivation(k)" /></div>
          @if (est) { <div class="fh-hscore-n"><span class="fh-badge-est" [title]="estTitle()">estimate</span></div> }
        </div>
      }
    </div>
    <div class="fh-hrows">
      <div class="fh-hrow fh-hrow-head"><span></span><span>walk <fh-info id="house.walk" /></span><span>within {{ l.choice_within_min }} min</span></div>
      @for (s of sets(); track s) {
        @let w = l.walks[s];
        <div class="fh-hrow" [class.fh-hrow-walk]="w.minutes != null" [class.hot]="travel.shownWalk() === s" (mouseenter)="w.minutes != null && travel.hoverWalk.set(s)"
             (mouseleave)="travel.hoverWalk.set(null)" (click)="w.minutes != null && travel.focusWalk(s)" [title]="w.target ? (w.chosen ? 'Your choice: ' : 'Nearest: ') + w.target + (w.metres != null ? ' · ' + w.metres + ' m' : '') + ' · click: zoom to the walk' : 'Nothing within ' + l.cutoff_min + ' min'">
          <span><i class="fh-hdot" [style.background]="dot(s)"></i>{{ l.set_labels[s] ?? s }}@if (w.chosen) { <small class="fh-hmine" title="You chose this place for this home">★ yours</small> }</span>
          <span class="fh-hmin" [style.color]="tone(w.minutes)">{{ w.minutes == null ? 'none near' : w.minutes + ' min' }}
            @if (w.metres != null) { <small>{{ w.metres }} m</small> }
            @if (byTransit(s); as t) { <small class="fh-hbus" [title]="'Transit to the same ' + (l.set_labels[s] ?? s) + ' (Compute transit routes)'">or {{ t | number: '1.0-0' }} min by transit</small> }</span>
          <span class="fh-hcount">{{ w.count_within }}</span>
        </div>
      }
    </div>
    @if (l.stops.reachable_stops != null) {
      <div class="fh-hnote">{{ l.stops.reachable_stops }} stops within a short walk · {{ modes() }}@if (peak(); as p) { · busiest window: {{ p.lines }} lines, {{ p.freq }} departures/h }</div>
    }
    <fh-explain helpId="house.services" [derivation]="l.derivation.services" />
  </section>`,
})
export class HouseHome {
  readonly loc = input.required<HouseLocation>();
  /** The tile value: transport and combined with reach (scores), services as measured. */
  protected value(k: IndexKey): number | null {
    const l = this.loc(), s = l.scores;
    return k === 'transport' ? s?.transport ?? l.transport : k === 'combined' ? s?.combined ?? l.combined : l.services;
  }
  protected derivation(k: IndexKey): Derivation | undefined {
    const l = this.loc(), s = l.scores;
    if (!s || k === 'services') return l.derivation[k];
    if (k === 'transport') return houseTransportDerivation(s);
    const parts = s.combined_parts ?? { transport: 0.5, services: 0.5 };
    return { label: 'Part', scale: 100, total: s.combined, note: 'combined = Σ partₖ · scoreₖ / Σ partₖ over the parts with a value (zone.yaml combined.parts); transport includes reach.',
      rows: [{ name: 'transport (access + reach)', input: s.transport == null ? '–' : `${s.transport} / 100`, score: s.transport == null ? null : s.transport / 100, weight: parts['transport'] ?? 0 },
        { name: 'services', input: s.services == null ? '–' : `${s.services} / 100`, score: s.services == null ? null : s.services / 100, weight: parts['services'] ?? 0 }] };
  }
  protected estTitle(): string {
    const rows = this.loc().scores?.reach_rows.filter((r) => r.estimate).map((r) => r.name) ?? [];
    return `Estimated: the minutes to ${rows.join(', ')} come from the Connectivity matrix (walk to a station + its stored minutes), not from a ResRobot trip from this home. Compute transit routes to your points makes them exact.`;
  }
  readonly transit = input<TransitResult | null>(null);
  protected travel = inject(HouseTravelStore);
  protected keys: IndexKey[] = ['transport', 'services', 'combined'];
  protected sets = computed(() => setOrder(this.loc()));
  protected label = (k: IndexKey) => INDEX_LABELS[k];
  protected colour = indexColour;
  protected dot = setColour;
  protected tone(m: number | null): string { return toneColor(walkTone(m, this.loc().walk_colours)); }
  protected modes = computed(() => this.loc().stops.modes.join(', ') || 'no transit');
  protected peak = computed(() => {
    const st = this.loc().stops;
    const wins = Object.keys(st.frequency ?? {});
    if (!wins.length) return null;
    const w = wins.reduce((a, b) => ((st.frequency![b] ?? 0) > (st.frequency![a] ?? 0) ? b : a));
    return { lines: st.lines?.[w] ?? '–', freq: st.frequency?.[w] ?? '–' };
  });
  /** Transit minutes to the same nearest target, when "Compute transit routes" found a faster trip than walking. */
  protected byTransit(set: string): number | null {
    const t = this.transit()?.trips.find((x: HouseTrip) => x.kind === 'service' && x.category === set);
    return t?.beats_walk && t.minutes != null ? t.minutes : null;
  }
}

/** "Its zone": the same rows for the zone (home-weighted medians), its indices and percentiles: the reference. */
@Component({
  selector: 'fh-house-zone',
  imports: [InfoButton, RouterLink, DecimalPipe],
  template: `
  @let l = loc();
  <section class="fh-hcard">
    <header><h2>Its zone</h2><a class="fh-hsub" [routerLink]="['/map/zone', l.zone.id]">{{ l.zone.name }}</a><fh-info id="house.zone" /></header>
    @if (l.zone_index; as z) {
      <div class="fh-hscores">
        @for (k of keys; track k) {
          <div class="fh-hscore" [style.--c]="colour(z[k])">
            <div class="fh-hscore-v">{{ z[k] == null ? '–' : (z[k]! | number: '1.0-0') }}</div>
            <div class="fh-hscore-l">{{ label(k) }} <fh-info [id]="'zone.' + k" [derivation]="z.derivation[k]" /></div>
            @if (z.percentiles[k] != null) { <div class="fh-hscore-n">p{{ z.percentiles[k] | number: '1.0-0' }}</div> }
          </div>
        }
      </div>
      <div class="fh-hrows">
        <div class="fh-hrow fh-hrow-head"><span></span><span>median walk</span><span>within {{ z.choice_within_min }} min</span></div>
        @for (s of sets(); track s) {
          <div class="fh-hrow">
            <span><i class="fh-hdot" [style.background]="dot(s)"></i>{{ l.set_labels[s] ?? s }}</span>
            <span class="fh-hmin">{{ zoneWalk(s) == null ? '–' : zoneWalk(s) + ' min' }}</span>
            <span class="fh-hcount">{{ z.services_detail[s]?.choice ?? '' }}</span>
          </div>
        }
      </div>
      <div class="fh-hnote">p = percentile among all zones (p70: better than 70 %). <fh-info id="zone.percentile" /></div>
    } @else {
      <div class="fh-hnote">Zone indices not available: run <code>findhome zone indices --all</code>.</div>
    }
  </section>`,
})
export class HouseZone {
  readonly loc = input.required<HouseLocation>();
  protected keys: IndexKey[] = ['transport', 'services', 'combined'];
  protected sets = computed(() => setOrder(this.loc()));
  protected label = (k: IndexKey) => INDEX_LABELS[k];
  protected colour = indexColour;
  protected dot = setColour;
  protected zoneWalk(s: string): number | null {
    const z = this.loc().zone_index;
    if (!z) return null;
    if (s === 'rail') return z.measured?.rail_access_min ?? null;
    if (s === 'bus') return z.measured?.bus_access_min ?? null;
    return z.services_detail[s]?.walk_min ?? null;
  }
}

/**
 * "Routes" from this home, in two tabs, each with its own button and its own paths on the maps (the tab chooses which
 * routes the house map and the zone view draw):
 * - **Your points**: one row per point with the free estimate, the computed commute, or the exact ResRobot itinerary
 *   once "Compute routes to your points" ran (its legs, changes), and the insight comparing it with the area;
 * - **Nearby services**: the itinerary to the nearest target of each set after "Compute routes to nearby services",
 *   with the walk it beats or not.
 * Each button shows its API call count (a dry run, no call); answers are cached. Hovering a row draws its route on
 * top with a glow. A computed route's row folds (closed by default): a click unfolds it (and frames the route on the
 * map) into its departures and rides (RouteDetail); a click on the route on the map unfolds its row too.
 */
@Component({
  selector: 'fh-house-routes',
  imports: [InfoButton, DecimalPipe, LegBadge, RouteDetail],
  template: `
  @let l = loc();
  <section class="fh-hcard" [class.collapsed]="!open()">
    <header><h2><button type="button" class="fh-hcard-tg" [attr.aria-expanded]="open()" (click)="open.set(!open())">Routes</button></h2>
      <span class="fh-hsub">from this home</span><fh-info id="house.transit" /></header>
    @if (open()) {
    <div class="fh-rtabs" role="tablist" aria-label="Routes">
      @for (b of tabs; track b.which) {
        <button type="button" role="tab" class="fh-rtab" [class.on]="store.tab() === b.which" [attr.aria-selected]="store.tab() === b.which"
          (click)="store.tab.set(b.which)">{{ b.label }} <span class="fh-rtab-n">{{ b.which === 'points' ? l.estimates.length : services().length }}</span></button>
      }
    </div>
    @let w = store.tab();
    <div class="fh-tbtns">
      <button type="button" [class]="store.isDone(id(), w) ? 'fh-btn-ghost' : 'fh-btn-glow'" [disabled]="!!store.busy()"
        (click)="store.compute(id(), w)" (mouseenter)="store.plan(id(), w)" (focus)="store.plan(id(), w)" [title]="title(w)">
        {{ store.isBusy(id(), w) ? 'Computing…' : (store.isDone(id(), w) ? (store.callsFor(id(), w) ? 'Get the other departures' : 'Compute again') : w === 'points' ? 'Compute routes to your points' : 'Compute routes to nearby services') }}
        @if (store.callsFor(id(), w); as n) { <span class="fh-calls">{{ n }} API call{{ n === 1 ? '' : 's' }}</span> }
        @else if (store.planFor(id(), w)) { <span class="fh-calls">cached</span> }
      </button>
    </div>
    @if (store.error()) { <div class="small text-danger mt-1">{{ store.error() }}</div> }
    @if (w === 'points' && l.routes?.due && !store.isDone(id(), 'points')) {
      <div class="fh-routes-due small mb-1">Scores {{ l.routes!.score | number: '1.2-2' }}, at or above the routes threshold
        ({{ l.routes!.min_score | number: '1.2-2' }}): its exact routes are due but not computed yet. Compute them here, or
        with the "Exact routes for the best homes" job.</div>
    }

    @if (w === 'points') {
      @for (e of l.estimates; track e.point_id) {
        @let t = trip(e.point_id);
        @let x = !!t && unfoldable(t);
        <div class="fh-trow" [class.fh-hot-able]="!!t" [class.hot]="!!t && store.shownTrip() === e.point_id" [class.unfolded]="x && isOpen(e.point_id)"
          (mouseenter)="t && store.hover.set(e.point_id)" (mouseleave)="t && store.hover.set(null)"
          (click)="t && (x ? toggle(e.point_id) : store.focusOn(e.point_id))"
          [title]="x ? (isOpen(e.point_id) ? 'Click: fold' : 'Click: unfold the route (departures, rides, stops and times) and zoom the map to it') : t ? 'Click: zoom the map to this route' : ''">
          <div class="d-flex align-items-baseline gap-2">
            @if (x) { <button type="button" class="fh-tchev" [attr.aria-expanded]="isOpen(e.point_id)" [attr.aria-label]="(isOpen(e.point_id) ? 'Fold ' : 'Unfold ') + e.label"
              (click)="$event.stopPropagation(); toggle(e.point_id)">›</button> }
            <span class="fh-grow">{{ e.label }}</span>
            @if (t && t.minutes != null) {
              <b>{{ t.minutes | number: '1.0-0' }} min</b><span class="fh-badge-ok" title="ResRobot itinerary from this home">exact</span>
            } @else if (e.minutes != null) {
              <b>~{{ e.minutes | number: '1.0-0' }} min</b>
              <span class="fh-badge-est" [title]="estimateTitle(e)">estimate</span>
            } @else { <span class="text-body-secondary small">not computed</span> }
            <fh-info id="house.estimate" />
          </div>
          @if (insight(e.point_id); as i) { @if (i.compare) { <div class="fh-tins" [style.color]="toneCss(i.tone)">{{ i.compare }}</div> } }
          @if (t) {
            <div class="fh-legs">
              @for (g of t.legs; track $index) {
                <fh-leg-badge [leg]="g" (mouseenter)="store.hover.set(t.point_id); store.hoverLeg.set({ trip: t.point_id, leg: $index })"
                  (mouseleave)="store.hoverLeg.set(null)" (click)="$event.stopPropagation(); store.focusOn(t.point_id, $index)" />
              }
              @if (t.transfers != null) { <span class="small text-body-secondary">{{ t.transfers }} change{{ t.transfers === 1 ? '' : 's' }}</span> }
              @if (t.options && t.options.length > 1) { <span class="fh-tdeps" title="Departures around the same time: unfold to step through them">{{ t.options.length }} departures</span> }
              @if (t.error) { <span class="small text-warning">{{ t.error }}</span> }
            </div>
            @if (x && isOpen(e.point_id)) { <fh-route-detail [id]="id()" [trip]="t" /> }
          }
        </div>
      }
      @if (store.isDone(id(), 'points') && l.estimates.length) { <div class="fh-legs-key">Each badge is one ride: the vehicle's symbol (metro, train, tram, bus, ferry), the line and
        the minutes on board, in the line's own colour; dashed: walking. Click a row (or its route on the map) to unfold
        it: the departures around the same time, and each ride with its stops, times and direction. Hover a ride to see it
        on the map; click it to zoom the map to it.</div> }
      @if (!l.estimates.length) { <div class="fh-hnote">No points with trips in config/locations.yaml.</div> }
      @else if (!store.isDone(id(), 'points')) { <div class="fh-hnote">Estimates until you compute the routes: then each point gets its exact itinerary, drawn on the map.</div> }
    } @else {
      @for (t of services(); track t.point_id) {
        @let x = unfoldable(t);
        <div class="fh-trow fh-hot-able" [class.hot]="store.shownTrip() === t.point_id" [class.unfolded]="x && isOpen(t.point_id)"
          (mouseenter)="store.hover.set(t.point_id)" (mouseleave)="store.hover.set(null)"
          (click)="x ? toggle(t.point_id) : store.focusOn(t.point_id)"
          [title]="x ? (isOpen(t.point_id) ? 'Click: fold' : 'Click: unfold the route (departures, rides, stops and times) and zoom the map to it') : 'Click: zoom the map to this route'">
          <div class="d-flex align-items-baseline gap-2">
            @if (x) { <button type="button" class="fh-tchev" [attr.aria-expanded]="isOpen(t.point_id)" [attr.aria-label]="(isOpen(t.point_id) ? 'Fold ' : 'Unfold ') + t.label"
              (click)="$event.stopPropagation(); toggle(t.point_id)">›</button> }
            <span class="fh-grow">{{ t.label }}</span>
            @if (walkOnly(t)) { <span class="small text-body-secondary" title="Too near for transit: the walk is drawn on the map">walk {{ t.minutes | number: '1.0-0' }} min</span> }
            @else if (t.minutes != null) { <b>{{ t.minutes | number: '1.0-0' }} min</b> }
            @else { <span class="small text-body-secondary">{{ t.error || 'no connection' }}</span> }
            @if (t.walk_min != null && !walkOnly(t)) {
              <span class="small" [class.text-success]="t.beats_walk" [class.text-body-secondary]="!t.beats_walk"
                [title]="'Walking to the same target: ' + t.walk_min + ' min'">{{ t.beats_walk ? 'beats' : 'vs' }} walk {{ t.walk_min | number: '1.0-0' }}′</span>
            }
          </div>
          @if (!walkOnly(t) && t.legs.length) {
            <div class="fh-legs">
              @for (g of t.legs; track $index) {
                <fh-leg-badge [leg]="g" (mouseenter)="store.hover.set(t.point_id); store.hoverLeg.set({ trip: t.point_id, leg: $index })"
                  (mouseleave)="store.hoverLeg.set(null)" (click)="$event.stopPropagation(); store.focusOn(t.point_id, $index)" />
              }
              @if (t.transfers) { <span class="small text-body-secondary">{{ t.transfers }} change{{ t.transfers === 1 ? '' : 's' }}</span> }
              @if (t.options && t.options.length > 1) { <span class="fh-tdeps" title="Departures around the same time: unfold to step through them">{{ t.options.length }} departures</span> }
            </div>
            @if (x && isOpen(t.point_id)) { <fh-route-detail [id]="id()" [trip]="t" /> }
          }
        </div>
      }
      @if (services().length) { <div class="fh-legs-key">Each badge is one ride: the vehicle's symbol (metro, train, tram, bus, ferry), the line and
        the minutes on board, in the line's own colour; dashed: walking. Click a row (or its route on the map) to unfold
        it: the departures around the same time, and each ride with its stops, times and direction. Hover a ride to see it
        on the map; click it to zoom the map to it.</div> }
      @if (!services().length) {
        <div class="fh-hnote">Not computed yet: the walks to the nearest services are on the map; the button asks ResRobot for the transit itinerary to each.</div>
      }
    }
    }
  </section>`,
  styles: [`
    .fh-rtabs { display: flex; gap: 4px; padding: 3px; margin: 2px 0 10px; border-radius: 999px; background: var(--fh-sub);
      border: 1px solid var(--bs-border-color); }
    .fh-rtab { flex: 1; border: 0; background: transparent; border-radius: 999px; padding: 4px 10px; font-size: .8rem; font-weight: 600;
      color: var(--bs-secondary-color); transition: background .2s, color .2s, box-shadow .2s; }
    .fh-rtab:hover { color: var(--bs-emphasis-color); }
    .fh-rtab.on { color: #fff; background: linear-gradient(135deg, #ff6ad5 0%, #c43dff 50%, #6a5cff 100%);
      box-shadow: 0 0 0 2px rgba(196, 61, 255, .18), 0 4px 12px -4px rgba(196, 61, 255, .75); text-shadow: 0 1px 1px rgba(0, 0, 0, .25); }
    .fh-rtab-n { display: inline-block; min-width: 18px; margin-left: 4px; padding: 0 5px; border-radius: 999px; font-size: .7rem;
      background: color-mix(in srgb, currentColor 18%, transparent); }
    .fh-tbtns { margin-bottom: 6px; }
    .fh-routes-due { color: var(--fh-amber, #b7791f); }
    .fh-tchev { flex: none; align-self: center; width: 18px; height: 18px; padding: 0; border: 0; border-radius: 999px; line-height: 1;
      font-size: .95rem; font-weight: 700; color: var(--bs-secondary-color); background: transparent; transition: transform .2s, color .2s, background .2s; }
    .fh-tchev:hover { color: var(--bs-emphasis-color); background: var(--fh-sub); }
    .fh-tchev[aria-expanded="true"] { transform: rotate(90deg); color: #c43dff; }
    .fh-tdeps { font-size: .68rem; padding: 0 7px; border-radius: 999px; color: #c43dff; background: rgba(196, 61, 255, .1);
      border: 1px solid rgba(196, 61, 255, .35); }
  `],
})
export class HouseRoutes {
  readonly loc = input.required<HouseLocation>();
  /** Start folded to the header (the listing page); the header's toggle opens it. */
  readonly collapsed = input(false);
  protected open = linkedSignal(() => !this.collapsed());
  protected store = inject(HouseTravelStore);
  protected id = computed(() => this.loc().listing.short_id);
  protected tabs: { which: TransitWhich; label: string }[] = [{ which: 'points', label: 'Your points' }, { which: 'services', label: 'Nearby services' }];
  /** The itineraries as the maps draw them: each trip with the departure picked in its unfolded row. */
  private result = computed(() => this.store.shown(this.id()));
  /** The rows unfolded (trip ids): all folded at first. */
  protected unfolded = signal<ReadonlySet<string>>(new Set());
  protected services = computed(() => (this.result()?.trips ?? []).filter((t) => t.kind === 'service'));
  protected walkOnly = walkOnly;
  protected toneCss = toneColor;

  constructor() {
    // count the calls up front (no API call: the server only checks its cache)
    effect(() => {
      this.loc();                          // again when the analysis changes: another nearest place is another route
      const id = this.id();
      untracked(() => { this.store.plan(id, 'points'); this.store.plan(id, 'services'); });
    });
    // a route pinned (a click on it on the map, or on its row): its row unfolds, with what the map card used to say
    effect(() => {
      const trip = this.store.pinned()?.trip;
      if (trip) untracked(() => { if (!this.unfolded().has(trip)) this.unfolded.update((s) => new Set(s).add(trip)); });
    });
  }

  /** A computed route with rides to show (not a walk too short for transit). */
  protected unfoldable(t: HouseTrip): boolean { return t.legs.length > 0 && !walkOnly(t); }
  protected isOpen(trip: string): boolean { return this.unfolded().has(trip); }
  /** Fold an unfolded row; unfold a folded one and frame its route on the map. */
  protected toggle(trip: string): void {
    const s = new Set(this.unfolded());
    if (s.delete(trip)) { this.unfolded.set(s); return; }
    this.unfolded.set(s.add(trip));
    this.store.focusOn(trip);
  }

  protected trip(pointId: string): HouseTrip | null { return this.result()?.trips.find((t) => t.kind === 'point' && t.point_id === pointId) ?? null; }
  protected insight(pointId: string) { return this.loc().insights.points.find((i) => i.point_id === pointId) ?? null; }
  protected estimateTitle(e: HouseLocation['estimates'][number]): string {
    if (e.source === 'stations') {
      const st = this.loc().stations[e.station ?? ''];
      return `Walk ${e.walk_min} min to ${st?.name ?? 'a station'}, then the stored station → point minutes (no API call)`;
    }
    return e.source === 'zone' ? 'The zone\'s value from the Connectivity matrix (no station data yet)' : '';
  }
  protected title(which: TransitWhich): string {
    const p = this.store.planFor(this.id(), which), c = this.store.callsFor(this.id(), which) ?? 0;
    const n = p ? `${c} API call${c === 1 ? '' : 's'} (${p.cached} cached${p.single ? `, of which ${p.single} with one departure only: asked again for the others` : ''})`
      : 'some API calls';
    return which === 'points'
      ? `Asks ResRobot for the public-transport itinerary from this home to each of your points (config/locations.yaml): ${n}. Drawn on the map along the real lines.`
      : `Asks ResRobot for the itinerary from this home to the nearest target of each service set (grocery, pharmacy, …): ${n}. Drawn on the map.`;
  }
}
