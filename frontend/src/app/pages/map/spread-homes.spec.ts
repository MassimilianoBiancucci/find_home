import { describe, expect, it } from 'vitest';
import { spreadHomes } from './spread-homes';

const home = (short_id: string, lon = 18, lat = 59.4, status = 'new') =>
  ({ type: 'Feature', geometry: { type: 'Point', coordinates: [lon, lat] }, properties: { short_id, status } });
const fc = (...features: any[]) => ({ type: 'FeatureCollection' as const, features });
const metres = (a: number[], b: number[]) =>
  Math.hypot((a[0] - b[0]) * 111_320 * Math.cos((59.4 * Math.PI) / 180), (a[1] - b[1]) * 111_320);
const pos = (c: any) => Object.fromEntries(c.features.map((f: any) => [f.properties.short_id, f.geometry.coordinates]));

describe('spreadHomes', () => {
  it('separates homes on the same spot, each with its own status, and keeps their true position', () => {
    const got = spreadHomes(fc(home('L-BBB2', 18, 59.4, 'contacted'), home('L-AAA1', 18, 59.4, 'shortlisted')));
    const p = pos(got);
    expect(metres(p['L-AAA1'], p['L-BBB2'])).toBeCloseTo(22, 1);
    expect(got.features.map((f: any) => f.properties.status)).toEqual(['contacted', 'shortlisted']);
    expect(got.features[0].properties).toMatchObject({ lon: 18, lat: 59.4 });
  });

  it('leaves a home alone on its spot where it is', () => {
    const alone = home('L-CCC3', 18.01);
    const got = spreadHomes(fc(home('L-AAA1'), home('L-BBB2'), alone));
    expect(got.features[2]).toBe(alone);
  });

  it('keeps neighbours apart in a big group, and the places when the order of the rows changes', () => {
    const many = Array.from({ length: 15 }, (_, i) => home(`L-${String(i).padStart(4, '0')}`));
    const p = pos(spreadHomes(fc(...many))), pts = Object.values(p) as number[][];
    const nearest = Math.min(...pts.flatMap((a, i) => pts.slice(i + 1).map((b) => metres(a, b))));
    expect(nearest).toBeGreaterThan(21.9);
    expect(pos(spreadHomes(fc(...[...many].reverse())))).toEqual(p);
  });
});
