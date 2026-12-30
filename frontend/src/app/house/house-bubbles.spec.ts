import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { walkTone } from '../format';
import { HouseLocation, TransitResult } from '../models';
import { ApiService } from '../services/api.service';
import { HouseHome, HouseRoutes, HouseZone } from './house-bubbles';
import { HouseTravelStore, mergeTrips, withPicks } from './house-travel.store';

const walk = (set: string, minutes: number | null, n = 1) =>
  ({ set, minutes, metres: minutes == null ? null : minutes * 78, target: minutes == null ? null : `Some ${set}`,
     target_lonlat: null, path: [], count_within: n });

const LOC = {
  lat: 59.3, lon: 18.0, cached: true, listing: { short_id: 'L-TEST', lat: 59.3, lon: 18.0 },
  zone: { id: 'Z1', name: 'Exempelby', district: 'D', kommun: 'K', neighbours: [] }, snapped: true, snap_m: 5,
  sets: ['grocery', 'vet', 'rail'], set_labels: { grocery: 'Groceries', vet: 'Vets', rail: 'Rail' },
  walks: { vet: walk('vet', null, 0), rail: walk('rail', 6), grocery: walk('grocery', 3, 4) },
  transport: 61, services: 80, combined: 70.5, windows: {},
  derivation: { transport: { label: 't', rows: [], total: 61, scale: 100 }, services: { label: 's', rows: [], total: 80, scale: 100 },
    combined: { label: 'c', rows: [], total: 70.5, scale: 100 } },
  services_detail: {}, stops: { reachable_stops: 3, modes: ['bus'] }, choice_within_min: 10, cutoff_min: 30,
  walk_colours: { green: 5, yellow: 10 }, station_walks: { s1: 4 }, stations: { s1: { name: 'near Exempel C', group: 'rail', lat: 0, lon: 0 } },
  estimates: [{ point_id: 'office', label: 'Office', minutes: 31, source: 'stations', station: 's1', walk_min: 4 }],
  zone_index: null,
  insights: { sets: [], points: [{ point_id: 'office', text: 'Office: 31 min estimate (better than 70% of zones)', compare: 'better than 70% of zones', tone: 'good' }] },
} as unknown as HouseLocation;

const TRANSIT: TransitResult = { destinations: 2, calls: 0, cached: 2, ttl_days: 30, provider: 'resrobot', trips: [
  { point_id: 'office', label: 'Office', category: 'work', kind: 'point', when_is: 'arrive_by', direction: 'to_point', day_type: 'weekday',
    slot: '08:30', minutes: 27, transfers: 1, est: false, legs: [
      { mode: 'walk', minutes: 4, from: { name: 'Home', lat: 0, lon: 0, time: null }, to: { name: 'Exempel C', lat: 0, lon: 0, time: null }, path: [] },
      { mode: 'metro', line: '17', color: '#2e8b57', minutes: 23, from: { name: 'Exempel C', lat: 0, lon: 0, time: null }, to: { name: 'Office', lat: 0, lon: 0, time: null }, path: [] }] },
  { point_id: 'service:grocery', label: 'Groceries', category: 'grocery', kind: 'service', when_is: 'depart_at', direction: 'to_point',
    day_type: 'weekday', slot: '10:00', minutes: 2, est: false, legs: [], walk_min: 3, beats_walk: true },
] };

function setup() {
  const kind = (w: string) => (w === 'points' ? 'point' : 'service');
  const api = { listingTransit: vi.fn((_id: string, dry: boolean, which = 'all') => of(dry
    ? { destinations: 2, calls: 2, cached: 0, ttl_days: 30, provider: 'resrobot' }
    : { ...TRANSIT, trips: TRANSIT.trips.filter((x) => which === 'all' || x.kind === kind(which)) })) };
  TestBed.configureTestingModule({ imports: [HouseHome, HouseZone, HouseRoutes], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
  return api;
}

describe('house bubbles', () => {
  it('tones walking minutes at the configured limits', () => {
    expect([5, 5.1, 10, 10.1].map((m) => walkTone(m))).toEqual(['good', 'neutral', 'neutral', 'bad']);
    expect(walkTone(null)).toBe('bad');
    expect(walkTone(7, { green: 8, yellow: 12 })).toBe('good');
  });

  it('lists the sets in payload order, services before stops, and says when nothing is near', () => {
    setup();
    const f = TestBed.createComponent(HouseHome);
    f.componentRef.setInput('loc', LOC);
    f.detectChanges();
    const rows = [...(f.nativeElement as HTMLElement).querySelectorAll('.fh-hrow:not(.fh-hrow-head)')];
    expect(rows.map((r) => r.querySelector('span')?.textContent?.trim())).toEqual(['Groceries', 'Vets', 'Rail']);
    expect(rows[1].textContent).toContain('none near');
  });

  it('shows the estimate first, then the exact itinerary after computing the routes to your points, a tab per kind', async () => {
    const api = setup();
    const f = TestBed.createComponent(HouseRoutes);
    f.componentRef.setInput('loc', LOC);
    f.detectChanges();
    await Promise.resolve();                         // the dry-run counts are requested in a microtask
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const store = TestBed.inject(HouseTravelStore);
    expect(el.textContent).toContain('~31 min');
    expect(el.textContent).toContain('estimate');
    expect(api.listingTransit).toHaveBeenCalledWith('L-TEST', true, 'points');
    expect(api.listingTransit).toHaveBeenCalledWith('L-TEST', true, 'services');
    const tabs = [...el.querySelectorAll<HTMLButtonElement>('.fh-rtab')];
    expect(tabs.map((t) => t.textContent?.replace(/\s+/g, ' ').trim().replace(/ \d+$/, ''))).toEqual(['Your points', 'Nearby services']);
    const compute = () => el.querySelector<HTMLButtonElement>('.fh-tbtns button')!;
    expect(compute().textContent?.replace(/\s+/g, ' ').trim()).toBe('Compute routes to your points 2 API calls');
    expect(store.showServices()).toBe(false);
    compute().click();
    f.detectChanges();
    expect(api.listingTransit).toHaveBeenCalledWith('L-TEST', false, 'points', true);
    expect(el.textContent).toContain('27 min');
    expect(el.querySelectorAll('.fh-leg').length).toBe(2);
    expect(store.showServices()).toBe(false);                                        // the points' routes are drawn
    // hovering a route row marks it for the maps
    (el.querySelector('.fh-trow') as HTMLElement).dispatchEvent(new Event('mouseenter'));
    expect(store.hover()).toBe('office');
    // the services' tab has its own button; computing them shows their routes on the maps
    tabs[1].click();
    f.detectChanges();
    expect(store.showServices()).toBe(true);
    expect(compute().textContent?.replace(/\s+/g, ' ').trim()).toBe('Compute routes to nearby services 2 API calls');
    compute().click();
    f.detectChanges();
    expect(api.listingTransit).toHaveBeenCalledWith('L-TEST', false, 'services', true);
    expect(store.tab()).toBe('services');
    store.tab.set('points');
  });

  it('loads cached routes by itself when the dry run counts 0 calls, without switching the tab', async () => {
    const api = { listingTransit: vi.fn((_id: string, dry: boolean, which = 'all') => of(dry
      ? { destinations: 1, calls: which === 'points' ? 0 : 1, cached: which === 'points' ? 1 : 0, ttl_days: 30, provider: 'resrobot' }
      : { ...TRANSIT, trips: TRANSIT.trips.filter((x) => x.kind === 'point') })) };
    TestBed.configureTestingModule({ imports: [HouseRoutes], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
    const f = TestBed.createComponent(HouseRoutes);
    f.componentRef.setInput('loc', LOC);
    f.detectChanges();
    await Promise.resolve();
    f.detectChanges();
    const store = TestBed.inject(HouseTravelStore);
    expect(api.listingTransit).toHaveBeenCalledWith('L-TEST', false, 'points');          // cached: fetched at once
    expect(api.listingTransit).not.toHaveBeenCalledWith('L-TEST', false, 'services');    // would cost a call: waits
    expect(store.isDone('L-TEST', 'points')).toBe(true);
    expect(store.tab()).toBe('points');
    expect((f.nativeElement as HTMLElement).textContent).toContain('27 min');
  });

  it('folds each computed route, unfolds it into its departures and rides, and draws the departure picked', () => {
    const leg = (line: string, t0: string, t1: string, minutes: number) => ({ mode: 'bus', line, color: '#d6232f', direction: 'Solna', minutes,
      from: { name: 'Duvkullavägen', lat: 0, lon: 0, time: t0 }, to: { name: 'Solnahallen', lat: 0, lon: 0, time: t1 }, path: [], on_track: true });
    const opts = [
      { minutes: 20, depart: '07:50', arrive: '08:10', transfers: 0, legs: [leg('512', '07:50', '08:10', 20)] },
      { minutes: 25, depart: '08:05', arrive: '08:30', transfers: 0, legs: [leg('513', '08:05', '08:30', 25)] },
    ];
    const office = { ...TRANSIT.trips[0], ...opts[1], options: opts, chosen: 1 };
    const api = { listingTransit: vi.fn((_id: string, dry: boolean) => of(dry
      ? { destinations: 1, calls: 0, cached: 1, ttl_days: 30, provider: 'resrobot' } : { ...TRANSIT, trips: [office] })) };
    TestBed.configureTestingModule({ imports: [HouseRoutes], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
    const store = TestBed.inject(HouseTravelStore);
    store.compute('L-TEST', 'points');
    const f = TestBed.createComponent(HouseRoutes);
    f.componentRef.setInput('loc', LOC);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    const row = () => el.querySelector('.fh-trow') as HTMLElement;
    expect(el.querySelector('.fh-rd')).toBeNull();                                   // folded at first
    expect(row().textContent).toContain('2 departures');
    row().click();
    f.detectChanges();
    expect(store.pinned()).toEqual({ trip: 'office', leg: undefined });              // unfolding frames the route
    const rd = el.querySelector('.fh-rd') as HTMLElement;
    expect([...rd.querySelectorAll('.fh-rd-dep')].map((b) => b.textContent?.trim())).toEqual(['07:50', '08:05']);
    expect(rd.querySelector('.fh-rd-dep.on')?.textContent?.trim()).toBe('08:05');    // the one the slot asks for
    expect(rd.textContent).toContain('scored');
    expect(rd.textContent).toContain('Bus 513 towards Solna');
    expect(rd.textContent).toContain('Duvkullavägen');
    (rd.querySelector('.fh-rd-arrow') as HTMLButtonElement).click();                // ‹ the earlier departure
    f.detectChanges();
    expect(store.picks()).toEqual({ 'L-TEST|office': 0 });
    expect(store.shown('L-TEST')?.trips[0].legs[0].line).toBe('512');                // what the maps draw
    expect(row().textContent).toContain('20 min');
    expect(el.querySelector('.fh-rd')?.textContent).not.toContain('scored');
    (el.querySelector('.fh-tchev') as HTMLButtonElement).click();                   // fold again
    f.detectChanges();
    expect(el.querySelector('.fh-rd')).toBeNull();
    store.focusOn('office', 0);                                                      // a click on the route on the map
    f.detectChanges();
    expect(el.querySelector('.fh-rd')).not.toBeNull();
    store.unpin();
  });

  it('offers later departures after the last one, asks before the API call, and picks the first new one', () => {
    const dep = (depart: string) => ({ minutes: 20, depart, arrive: '09:00', transfers: 0, legs: TRANSIT.trips[0].legs });
    const office = { ...TRANSIT.trips[0], ...dep('08:05'), options: [dep('07:50'), dep('08:05')], chosen: 1, departures: 2 };
    const later = vi.fn((_id: string, _trip: string) => of({ point_id: 'office', added: 1, departures: 3, chosen: 1, options: [...office.options, dep('08:20')] }));
    const api = { laterDepartures: later, listingTransit: vi.fn((_id: string, dry: boolean) => of(dry
      ? { destinations: 1, calls: 0, cached: 1, ttl_days: 30, provider: 'resrobot' } : { ...TRANSIT, trips: [office] })) };
    TestBed.configureTestingModule({ imports: [HouseRoutes], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
    const store = TestBed.inject(HouseTravelStore);
    store.compute('L-TEST', 'points');
    const f = TestBed.createComponent(HouseRoutes);
    f.componentRef.setInput('loc', LOC);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    (el.querySelector('.fh-trow') as HTMLElement).click();
    f.detectChanges();
    const more = () => el.querySelector<HTMLButtonElement>('.fh-rd-arrow.more');
    more()!.click();
    f.detectChanges();
    expect(later).not.toHaveBeenCalled();                                            // asked first
    expect(el.querySelector('.fh-rd-ask')!.textContent).toContain('after 08:05');
    expect(el.querySelector('.fh-rd-ask')!.textContent).toContain('1 API call');
    el.querySelector<HTMLButtonElement>('.fh-rd-ask .fh-btn-glow')!.click();
    f.detectChanges();
    expect(later).toHaveBeenCalledWith('L-TEST', 'office');
    expect(el.querySelector('.fh-rd-ask')).toBeNull();
    expect([...el.querySelectorAll('.fh-rd-dep')].map((b) => b.textContent?.trim())).toEqual(['07:50', '08:05', '08:20']);
    expect(el.querySelector('.fh-rd-dep.on')?.textContent?.trim()).toBe('08:20');
    later.mockReturnValueOnce(of({ point_id: 'office', added: 0, departures: 3, chosen: 1, options: [] }));
    more()!.click(); f.detectChanges();
    el.querySelector<HTMLButtonElement>('.fh-rd-ask .fh-btn-glow')!.click(); f.detectChanges();
    expect(el.textContent).toContain('no later departures');
    store.unpin();
  });

  it('replaces a trip by its picked departure only when it has one', () => {
    const r = { ...TRANSIT, trips: [{ ...TRANSIT.trips[0], options: [{ minutes: 9, legs: [] }, { minutes: 27, legs: [] }], chosen: 1 }] };
    expect(withPicks(r, 'L-TEST', {})).toBe(r);
    expect(withPicks(r, 'L-TEST', { 'L-TEST|office': 1 })).toBe(r);
    expect(withPicks(r, 'L-TEST', { 'L-TEST|office': 0 })?.trips[0].minutes).toBe(9);
    expect(withPicks(r, 'L-X', { 'L-TEST|office': 0 })).toBe(r);
  });

  it('offers to get the other departures of routes cached with one only, counting their calls', async () => {
    const api = { listingTransit: vi.fn((_id: string, dry: boolean) => of(dry
      ? { destinations: 4, calls: 0, cached: 4, single: 3, ttl_days: 30, provider: 'resrobot' }
      : { ...TRANSIT, trips: TRANSIT.trips.filter((x) => x.kind === 'point') })) };
    TestBed.configureTestingModule({ imports: [HouseRoutes], providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
    const f = TestBed.createComponent(HouseRoutes);
    f.componentRef.setInput('loc', LOC);
    f.detectChanges();
    await Promise.resolve();
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(api.listingTransit).toHaveBeenCalledWith('L-TEST', false, 'points');       // cached ones load at once, as they are
    const btn = el.querySelector<HTMLButtonElement>('.fh-tbtns button')!;
    expect(btn.textContent?.replace(/\s+/g, ' ').trim()).toBe('Get the other departures 3 API calls');
    btn.click();
    f.detectChanges();
    expect(api.listingTransit).toHaveBeenLastCalledWith('L-TEST', false, 'points', true);
    expect(btn.textContent?.replace(/\s+/g, ' ').trim()).toBe('Compute again cached');
  });

  it('shows transport with reach, marked estimate with an orange dot when some minutes are estimated', () => {
    setup();
    const f = TestBed.createComponent(HouseHome);
    const scores = { transport: 44, transport_access: 50, reach: 40, services: 60, combined: 52, combined_parts: { transport: 0.5, services: 0.5 },
      estimated: true, reach_cfg: { weight: 0.6, good_min: 20, bad_min: 60 }, derivation: { label: 'Part', rows: [], total: 44, scale: 100 },
      reach_rows: [{ name: 'Office', input: '40 min · estimate', score: 0.5, weight: 1, source: 'stations', estimate: true }] };
    f.componentRef.setInput('loc', { ...LOC, scores });
    f.detectChanges();
    const tiles = [...(f.nativeElement as HTMLElement).querySelectorAll('.fh-hscore')];
    expect(tiles.map((t) => t.querySelector('.fh-hscore-v')?.textContent?.trim()).slice(0, 3)).toEqual(['44', String(LOC.services ?? '–'), '52']);
    expect(tiles[0].querySelector('.fh-est-dot')).not.toBeNull();
    expect(tiles[0].textContent).toContain('estimate');
    expect(tiles[1].querySelector('.fh-est-dot')).toBeNull();                       // services are never estimated
  });

  it('keeps the other kind when one kind is computed again', () => {
    const r = mergeTrips(TRANSIT, 'points', { ...TRANSIT, trips: [] });
    expect(r.trips.map((t) => t.point_id)).toEqual(['service:grocery']);
  });

  it('shows "or N min by transit" on a service row when transit beats walking', () => {
    setup();
    const f = TestBed.createComponent(HouseHome);
    f.componentRef.setInput('loc', LOC);
    f.componentRef.setInput('transit', TRANSIT);
    f.detectChanges();
    expect((f.nativeElement as HTMLElement).querySelector('.fh-hbus')?.textContent).toContain('or 2 min by transit');
  });
  it('keeps a clicked route or walk highlighted until it is unpinned; hovering shows another meanwhile', () => {
    setup();
    const store = TestBed.inject(HouseTravelStore);
    store.focusOn('p1', undefined, 2);
    expect(store.shownTrip()).toBe('p1');
    expect(store.shownLeg()).toEqual({ trip: 'p1', leg: 2 });
    store.hover.set('p2');
    expect(store.shownTrip()).toBe('p2');                                           // the hover wins while it lasts
    store.hover.set(null);
    expect(store.shownTrip()).toBe('p1');                                           // then the pinned route again
    store.focusWalk('grocery');
    expect(store.shownWalk()).toBe('grocery');
    expect(store.shownTrip()).toBeNull();                                           // one pin at a time
    store.unpin();
    expect(store.shownWalk()).toBeNull();
  });
});
