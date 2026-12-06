import { describe, expect, it } from 'vitest';
import { transitFeatures } from '../pages/map/house-layer.service';
import { TransitResult } from '../models';
import { routePopup, walkPopup } from './route-popup';

const result = { trips: [{ point_id: 'work', label: 'Work', kind: 'point', minutes: 37, transfers: 1, legs: [
  { mode: 'walk', line: null, minutes: 6, distance_m: 412, from: { name: 'Home', lat: 59.37, lon: 17.93, time: null },
    to: { name: 'Duvkullavägen', lat: 59.371, lon: 17.94, time: null }, path: [[17.93, 59.37], [17.935, 59.3705], [17.94, 59.371]] },
  { mode: 'bus', line: '512', direction: 'Solna centrum', minutes: 15, color: '#d6232f',
    from: { name: 'Duvkullavägen', lat: 59.371, lon: 17.94, time: '2026-12-08T08:02:00' },
    to: { name: 'Solnahallen', lat: 59.36, lon: 18.0, time: '2026-12-08T08:17:00' }, path: [[17.94, 59.371], [17.97, 59.365], [18.0, 59.36]], on_track: true },
] }] } as unknown as TransitResult;

describe('route legs on the house map', () => {
  it('carries each leg, with its index, for the card and the leg highlight', () => {
    const f = transitFeatures(result, { kind: 'point' }).features.map((x: any) => x.properties);
    expect(f.map((p: any) => [p.trip, p.leg, p.mode, p.line])).toEqual([['work', 0, 'walk', null], ['work', 1, 'bus', '512']]);
    expect(f[1]).toMatchObject({ from: 'Duvkullavägen', to: 'Solnahallen', direction: 'Solna centrum', trip_label: 'Work', trip_minutes: 37 });
  });

  it('shows the vehicle and line on the line colour, the stops with times, the direction and the trip', () => {
    const p = transitFeatures(result, { kind: 'point' }).features[1].properties as Record<string, any>;
    const el = routePopup(p);
    const head = el.querySelector('.fh-rp-head') as HTMLElement;
    expect(head.textContent).toContain('Bus');
    expect(head.textContent).toContain('512');
    expect(head.textContent).toContain('15 min on board');
    expect(head.style.background).toContain('rgb(214, 35, 47)');
    expect(head.querySelector('svg path')).toBeTruthy();
    expect(el.textContent).toContain('Duvkullavägen 08:02');
    expect(el.textContent).toContain('Solnahallen 08:17');
    expect(el.textContent).toContain('towards Solna centrum');
    expect(el.textContent).toContain('Work · 37 min · 1 change');
    const walk = routePopup(transitFeatures(result, { kind: 'point' }).features[0].properties as Record<string, any>);
    expect(walk.textContent).toContain('Walk');
    expect(walk.textContent).toContain('412 m');
  });

  it('escapes stop names', () => {
    const el = routePopup({ mode: 'bus', line: '1', from: '<b>x</b>', to: 'y', trip_label: 't' });
    expect(el.querySelector('.fh-rp-stop')?.innerHTML).toContain('&lt;b&gt;x&lt;/b&gt;');
  });
  it('describes a walk to a service with its tone and target', () => {
    const el = walkPopup({ set: 'grocery', label: 'Grocery', colour: '#4caf50', name: 'ICA <Nära>', minutes: 6, metres: 480,
      tone: 'good', count: 3, within: 10, nearby: 4 });
    expect(el.querySelector('.fh-rp-head')?.textContent).toContain('Walk to Grocery');
    expect(el.querySelector('.fh-rp-tone')?.getAttribute('style')).toContain('#2fbf71');
    expect(el.innerHTML).toContain('ICA &lt;Nära&gt;');
    expect(el.textContent).toContain('480 m along the streets');
    expect(el.textContent).toContain('3 within 10 min · 4 shown on the map');
  });
});
