import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { HouseLocation, TransitResult } from '../models';
import { ApiService } from '../services/api.service';
import { HouseTravelStore } from './house-travel.store';
import { ServiceCompare } from './service-compare';
import { ServicePlacesStore } from './service-places.store';

const place = (id: string, name: string, minutes: number) => ({ id, name, minutes, lat: 59, lon: 18, category: 'gym', hours: null });
const loc = (over = {}) => ({
  listing: { short_id: 'L-TEST' }, sets: ['gym', 'bus'], set_labels: { gym: 'Gyms', bus: 'Bus stops' }, walk_colours: { green: 5, yellow: 10 },
  choice_within_min: 10, cutoff_min: 30,
  walks: { bus: { nearby: [] }, gym: { target_id: 'n1', chosen: false, minutes: 3, nearby: [place('n1', 'Small gym', 3), place('n2', 'SATS Exempel', 12)],
    excluded: [place('n9', 'Bad gym', 2)],
    by_category: [{ category: 'sats', label: 'SATS', place: place('n2', 'SATS Exempel', 12) }, { category: 'gym', label: 'other gym', place: null }], ...over } },
} as unknown as HouseLocation);

function setup() {
  const ok = () => vi.fn(() => of({ updating: 2 }));
  const api = { excludePlace: ok(), restorePlace: ok(), choosePlace: ok(), clearPlace: ok(), excludedPlaces: vi.fn(() => of({ updating: 0, items: [
    { poi_id: 'n8', category: 'gym', name: 'Old gym', lat: 59, lon: 18, excluded_at: '', in_data: false }] })) };
  TestBed.configureTestingModule({ imports: [ServiceCompare], providers: [{ provide: ApiService, useValue: api }] });
  return api;
}
const button = (el: HTMLElement, text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent!.includes(text)) as HTMLButtonElement | undefined;

describe('nearby services: exclude, choose, restore', () => {
  it('marks the place clicked on the map, excludes a place and chooses another', () => {
    const api = setup();
    const f = TestBed.createComponent(ServiceCompare);
    f.componentRef.setInput('loc', loc()); f.componentRef.setInput('set', 'gym'); f.componentRef.setInput('marked', 'n2');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.fh-sc-row.marked')!.textContent).toContain('SATS Exempel');
    const used = el.querySelector('.fh-sc-row.used') as HTMLElement;
    expect(button(used, 'Use this one')).toBeUndefined();                       // already the one walked to
    button(used, 'Exclude')!.click();
    expect(api.excludePlace).toHaveBeenCalledWith('n1', 'L-TEST');
    const store = TestBed.inject(ServicePlacesStore);
    expect(store.changed()?.id).toBe('L-TEST');
    expect(store.note()).toContain('2 other homes');
    f.detectChanges();
    button(el, 'Use this one')!.click();
    expect(api.choosePlace).toHaveBeenCalledWith('L-TEST', 'gym', 'n2');
  });

  it('the panel compares one set without the stops, shows the closest of each kind, and restores', () => {
    const api = setup();
    const f = TestBed.createComponent(ServiceCompare);
    f.componentRef.setInput('loc', loc()); f.componentRef.setInput('set', 'gym');
    f.detectChanges();
    const el = f.nativeElement as HTMLElement, text = () => el.textContent!.replace(/\s+/g, ' ');
    expect(el.querySelectorAll('[role=tab]').length).toBe(1);
    expect(text()).toContain('Closest SATS: SATS Exempel · 12 min');
    expect(text()).toContain('Closest other gym: none within 30 min');
    button(el, 'Restore')!.click();
    expect(api.restorePlace).toHaveBeenCalledWith('n9', 'L-TEST');
    button(el, 'every excluded place (1)')!.click(); f.detectChanges();
    expect(text()).toContain('no longer in the data');
  });

  it('a change drops the services\' routes and keeps the ones to your points', () => {
    setup();
    const t = TestBed.inject(HouseTravelStore);
    t.results.set({ 'L-TEST': { trips: [{ kind: 'point', point_id: 'office' }, { kind: 'service', point_id: 'service:gym' }] } as unknown as TransitResult });
    t.done.set({ 'L-TEST': ['points', 'services'] });
    t.dropServices('L-TEST');
    expect(t.results()['L-TEST'].trips.map((x) => x.point_id)).toEqual(['office']);
    expect(t.done()['L-TEST']).toEqual(['points']);
  });
});
