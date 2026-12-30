import { Injectable, computed, inject, signal } from '@angular/core';
import { HouseTrip, TransitPlan, TransitResult } from '../models';
import { ApiService, apiError } from '../services/api.service';

/** What a "Compute transit routes" button asks for: your points (locations.yaml) or the nearest services. */
export type TransitWhich = 'points' | 'services';
const KIND: Record<TransitWhich, HouseTrip['kind']> = { points: 'point', services: 'service' };

/** The itineraries with the departure picked in the Routes card in place of the chosen one (`picks`: `${id}|${trip}`
 *  → option index); a trip without options, or without a pick, stays as computed. */
export function withPicks(r: TransitResult | null, id: string, picks: Record<string, number>): TransitResult | null {
  if (!r) return null;
  let changed = false;
  const trips = r.trips.map((t) => {
    const i = picks[`${id}|${t.point_id}`], o = i != null && i !== t.chosen ? t.options?.[i] : undefined;
    if (!o) return t;
    changed = true;
    return { ...t, ...o };
  });
  return changed ? { ...r, trips } : r;
}

/** The merged itineraries of a listing with the trips of one kind replaced by a new answer. */
export function mergeTrips(old: TransitResult | undefined, which: TransitWhich, r: TransitResult): TransitResult {
  const keep = (old?.trips ?? []).filter((t) => t.kind !== KIND[which]);
  return { ...r, destinations: keep.length + r.trips.length, trips: [...keep, ...r.trips] };
}

/**
 * "Compute transit routes" state per listing, shared by the house page and the 3D house view: the call counts
 * (dry runs, no API calls) for your points and for the services, the itineraries once computed (both kinds merged),
 * the Routes tab (whose routes the maps draw), and the route under the mouse. Routes already cached load by themselves.
 * Results stay for the session; the server caches them.
 */
@Injectable({ providedIn: 'root' })
export class HouseTravelStore {
  private api = inject(ApiService);
  /** Dry-run counts per `${id}|${which}`. */
  readonly plans = signal<Record<string, TransitPlan>>({});
  readonly results = signal<Record<string, TransitResult>>({});
  /** Which kinds were computed per listing. */
  readonly done = signal<Record<string, TransitWhich[]>>({});
  /** `${id}|${which}` while computing. */
  readonly busy = signal<string | null>(null);
  readonly error = signal('');
  /** The Routes tab: whose paths the maps draw, your points' or the nearby services'. Computing the services shows them. */
  readonly tab = signal<TransitWhich>('points');
  /** The maps draw the services' routes (the Nearby services tab) rather than your points'. */
  readonly showServices = computed(() => this.tab() === 'services');
  /** What the maps draw (transitFeatures options): the tab's routes only. */
  readonly draw = computed(() => ({ kind: this.showServices() ? 'service' as const : 'point' as const }));
  /** The trip (point_id, or service:<set>) under the mouse, on a map or in the list: drawn on top, glowing. */
  readonly hover = signal<string | null>(null);
  /** The leg under the mouse (a badge in the list, or a line on the map): drawn over its trip with a white edge. */
  readonly hoverLeg = signal<{ trip: string; leg: number } | null>(null);
  /** A trip (or one of its legs) to frame on the map: set by a click in the list or on the map; `n` makes a repeat count. */
  readonly focus = signal<{ trip: string; leg?: number; n: number } | null>(null);
  /** Frame a trip (or one leg) and pin it: it stays highlighted until a click elsewhere (`pinLeg`: the leg to keep edged). */
  focusOn(trip: string, leg?: number, pinLeg = leg): void {
    this.pinned.set({ trip, leg: pinLeg });
    this.focus.set({ trip, leg, n: (this.focus()?.n ?? 0) + 1 });
  }
  /** The trip, leg or walk last clicked: kept highlighted (and its card shown) until a click elsewhere or Escape. */
  readonly pinned = signal<{ trip?: string; leg?: number; walk?: string } | null>(null);
  unpin(): void { if (this.pinned()) this.pinned.set(null); }
  /** What the map highlights: the hovered thing, else the pinned one. */
  readonly shownTrip = computed(() => this.hover() ?? this.pinned()?.trip ?? null);
  readonly shownLeg = computed(() => {
    const h = this.hoverLeg(), p = this.pinned();
    return h ?? (p?.trip != null && p.leg != null ? { trip: p.trip, leg: p.leg } : null);
  });
  readonly shownWalk = computed(() => this.hoverWalk() ?? this.pinned()?.walk ?? null);
  /** The walk to a service set under the mouse (the map, its legend chip, a row of This home): on top, glowing, animated. */
  readonly hoverWalk = signal<string | null>(null);
  /** A walk to frame on the map: set by a click on it or on its row; `n` makes a repeat count. */
  readonly walkFocus = signal<{ set: string; n: number } | null>(null);
  focusWalk(set: string): void { this.pinned.set({ walk: set }); this.walkFocus.set({ set, n: (this.walkFocus()?.n ?? 0) + 1 }); }

  /** The departure picked per trip in the Routes card (`${id}|${trip}` → option index): what the maps draw. */
  readonly picks = signal<Record<string, number>>({});
  /** The departure shown for a trip: the picked one, else the one the slot asks for. */
  pickOf(id: string, trip: HouseTrip): number { return this.picks()[`${id}|${trip.point_id}`] ?? trip.chosen ?? 0; }
  pick(id: string, trip: string, i: number): void { this.picks.update((m) => ({ ...m, [`${id}|${trip}`]: i })); }
  /** The trip whose later departures are being asked (`${id}|${trip}`). */
  readonly extending = signal<string | null>(null);
  /** Ask ResRobot for the departures after the last one of a route (explicit user action, one call). They join the
   *  route, and the first new one is picked. `done` gets how many were added, or the error. */
  loadLater(id: string, trip: string, done: (added: number, error?: string) => void): void {
    if (this.extending()) return;
    this.extending.set(`${id}|${trip}`);
    this.api.laterDepartures(id, trip).subscribe({
      next: (r) => {
        this.extending.set(null);
        if (r.added && r.options) {
          const options = r.options;
          this.results.update((m) => (m[id] ? { ...m, [id]: { ...m[id], trips: m[id].trips.map((t) =>
            t.point_id === trip ? { ...t, options, chosen: r.chosen ?? 0, departures: r.departures } : t) } } : m));
          this.pick(id, trip, options.length - r.added);
        }
        done(r.added);
      },
      error: (e) => { this.extending.set(null); done(0, apiError(e)); },
    });
  }
  /** A listing's itineraries as drawn: each trip with its picked departure. */
  shown(id: string): TransitResult | null { return withPicks(this.results()[id] ?? null, id, this.picks()); }

  planFor(id: string, which: TransitWhich): TransitPlan | null { return this.plans()[`${id}|${which}`] ?? null; }
  isBusy(id: string, which: TransitWhich): boolean { return this.busy() === `${id}|${which}`; }
  isDone(id: string, which: TransitWhich): boolean { return (this.done()[id] ?? []).includes(which); }
  /** The ResRobot calls a Compute would spend: the routes not cached, and those cached with one departure only. */
  callsFor(id: string, which: TransitWhich): number | null {
    const p = this.planFor(id, which);
    return p ? p.calls + (p.single ?? 0) : null;
  }

  /** Count the calls (server dry run); called when the buttons are shown or hovered. When every route of that kind is
   *  already cached (0 calls), they are loaded at once: the same request answers from the cache, no ResRobot call. */
  plan(id: string, which: TransitWhich): void {
    const k = `${id}|${which}`;
    if (this.plans()[k]) return;
    this.api.listingTransit(id, true, which).subscribe({
      next: (p) => {
        this.plans.update((m) => ({ ...m, [k]: p }));
        if (p.calls === 0 && p.destinations > 0 && !this.isDone(id, which)) this.loadCached(id, which);
      },
      error: () => {},
    });
  }

  /** Cached routes of one kind, fetched without the busy state or a tab switch (the user did not ask). */
  private loadCached(id: string, which: TransitWhich): void {
    this.api.listingTransit(id, false, which).subscribe({
      next: (r) => {
        this.results.update((m) => ({ ...m, [id]: mergeTrips(m[id], which, r) }));
        this.done.update((m) => ({ ...m, [id]: [...new Set([...(m[id] ?? []), which])] }));
      },
      error: () => {},
    });
  }

  /** Ask ResRobot for the itineraries of one kind (explicit user action): the routes not cached, and those cached
   *  with their own departure only (`refresh`), so every route gets the departures around its time. */
  compute(id: string, which: TransitWhich): void {
    if (this.busy()) return;
    const k = `${id}|${which}`;
    this.busy.set(k);
    this.error.set('');
    this.api.listingTransit(id, false, which, true).subscribe({
      next: (r) => {
        this.results.update((m) => ({ ...m, [id]: mergeTrips(m[id], which, r) }));
        this.plans.update((m) => ({ ...m, [k]: { ...r, calls: 0, cached: r.destinations, single: 0 } }));
        this.done.update((m) => ({ ...m, [id]: [...new Set([...(m[id] ?? []), which])] }));
        this.tab.set(which);
        this.busy.set(null);
      },
      error: (e) => { this.error.set(apiError(e)); this.busy.set(null); },
    });
  }

  /** The nearby services changed (a place excluded, restored or chosen): forget the services' routes, which may lead to
   *  the old places. Of one home, or of every home (`id` null). Their calls are counted again when asked (plan()). */
  dropServices(id: string | null): void {
    const mine = (k: string) => (id == null ? k.endsWith('|services') : k === `${id}|services`);
    this.plans.update((m) => Object.fromEntries(Object.entries(m).filter(([k]) => !mine(k))));
    const each = <T>(m: Record<string, T>, f: (v: T) => T) =>
      Object.fromEntries(Object.entries(m).map(([k, v]) => [k, id == null || k === id ? f(v) : v]));
    this.results.update((m) => each(m, (r) => ({ ...r, trips: r.trips.filter((t) => t.kind !== 'service') })));
    this.done.update((m) => each(m, (d) => d.filter((w) => w !== 'services')));
    this.picks.update((m) => Object.fromEntries(Object.entries(m).filter(([k]) =>
      !(k.includes('|service:') && (id == null || k.startsWith(`${id}|`))))));
  }

  result(id: string): TransitResult | null { return this.results()[id] ?? null; }
}
