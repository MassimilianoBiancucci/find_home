import { describe, expect, it } from 'vitest';
import { badgeId, houseId, parseBadgeId, parseHouseId } from '../../components/map-icons';
import { BADGE_IMAGE, BADGE_OFFSET, BADGE_SIZE, badgeOffset, listingFilters, statusBadgeKey } from './map-shell';

describe('house markers by status', () => {
  it('names the house by its score colour and the badge by the status colour and symbol', () => {
    expect(houseId('#1F9D55')).toBe('house:1f9d55');
    expect(houseId('#1f9d55', '#2F6BFF', 'mail')).toBe('house:1f9d55:2f6bff:mail');      // legends: the house with its badge
    expect(parseHouseId('house:1f9d55')).toEqual({ color: '#1f9d55', badge: null, mark: 'check' });
    expect(parseHouseId('house:zzz')).toBeNull();
    expect(badgeId('#2F6BFF', 'mail')).toBe('badge:2f6bff:mail');
    expect(parseBadgeId('badge:2f6bff:eye')).toEqual({ color: '#2f6bff', mark: 'eye' });
    expect(parseBadgeId('badge:2f6bff:nonsense')?.mark).toBe('check');
    expect(parseBadgeId('house:2f6bff')).toBeNull();
  });

  it('gives no badge while new, then the status colour with its symbol', () => {
    expect(statusBadgeKey('new')).toBe('');
    expect(statusBadgeKey('shortlisted')).toBe('19b8e6:check');
    expect(statusBadgeKey('contacted')).toBe('2f6bff:mail');
    expect(statusBadgeKey('viewing')).toBe('14b8a6:eye');
    expect(statusBadgeKey('applied')).toBe('ec4899:form');
    expect(statusBadgeKey('rejected')).toBe('ff2d55:x');
    expect(statusBadgeKey('some_custom_status')).toBe('8a8aa0:check');
    const match = BADGE_IMAGE[2] as unknown[];
    expect(match[match.length - 1]).toBe('8a8aa0:check');
    expect(JSON.stringify(listingFilters(null)['listings-badge'])).toContain('"new"');      // only once you dealt with it
  });

  it('sizes the badge by the zoom only and puts it on the house corner, off the centre of a small house', () => {
    expect(BADGE_SIZE).toEqual(['interpolate', ['linear'], ['zoom'], 9, 0.75, 13, 0.9, 16, 1.05]);
    expect(JSON.stringify(BADGE_SIZE)).not.toContain('score');
    expect(badgeOffset(1.1, 0.6, 0.95)).toEqual([15.68, -15.68]);      // 9 × 1.1 × 0.95 = 9.4 px, in badge pixels at 0.6
    expect(badgeOffset(0.85, 0.5, 0.2)).toEqual([15.6, -15.6]);         // a tiny house: 1.3 badge radii off the centre
    expect(JSON.stringify(BADGE_OFFSET)).toContain('"score"');
  });
});

describe('the badge layer in MapLibre', () => {
  it('passes the style rules and evaluates to an image and a corner offset', async () => {
    const { validateStyleMin, createExpression, latest } = await import('@maplibre/maplibre-gl-style-spec');
    const { HOUSE_IMAGE } = await import('./map-shell');
    const style: any = { version: 8, sources: { listings: { type: 'geojson', data: { type: 'FeatureCollection', features: [] } } }, layers: [
      { id: 'listings', type: 'symbol', source: 'listings', layout: { 'icon-image': HOUSE_IMAGE } },
      { id: 'listings-badge', type: 'symbol', source: 'listings', filter: listingFilters(null)['listings-badge'],
        layout: { 'icon-image': BADGE_IMAGE, 'icon-size': BADGE_SIZE, 'icon-offset': BADGE_OFFSET, 'icon-anchor': 'center' } }] };
    expect(validateStyleMin(style)).toEqual([]);
    const spec = (latest as any).layout_symbol;
    const off = createExpression(BADGE_OFFSET, spec['icon-offset']), img = createExpression(BADGE_IMAGE, spec['icon-image']);
    if (off.result !== 'success' || img.result !== 'success') throw new Error('the badge expressions do not compile');
    const at = (zoom: number, score: number | null) => off.value.evaluate({ zoom } as any, { properties: { score, status: 'contacted' } } as any);
    expect(at(13, 0.7)).toEqual(badgeOffset(1.1, 0.9, 0.95));
    expect(at(13, null)).toEqual(badgeOffset(1.1, 0.9, 0.6));
    expect(String((img.value.evaluate({ zoom: 13 } as any, { properties: { status: 'contacted' } } as any) as any).name)).toBe('badge:2f6bff:mail');
  });
});
