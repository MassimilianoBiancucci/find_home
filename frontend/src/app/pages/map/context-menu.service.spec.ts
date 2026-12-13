import { DestroyRef } from '@angular/core';
import { describe, expect, it } from 'vitest';
import { ContextMenuService, MenuContext } from './context-menu.service';
import { listingAt, placeAt } from './map-shell';

class FakeDestroy implements Partial<DestroyRef> {
  private fns: (() => void)[] = [];
  onDestroy(fn: () => void) { this.fns.push(fn); return () => {}; }
  destroy() { this.fns.forEach((f) => f()); }
}

const at: MenuContext = { lat: 59.3, lon: 18.0, x: 10, y: 20, zone: null };

describe('ContextMenuService', () => {
  it('orders entries, drops a mode\'s entries when it is destroyed and runs an entry with the click context', () => {
    const menu = new ContextMenuService();
    const shell = new FakeDestroy(), mode = new FakeDestroy();
    const ran: MenuContext[] = [];
    menu.register(shell as unknown as DestroyRef, [
      { id: 'b', order: 20, label: () => 'B', run: () => undefined },
      { id: 'a', order: 10, label: () => 'A', run: (c) => ran.push(c) },
    ]);
    menu.register(mode as unknown as DestroyRef, [{ id: 'm', label: () => 'M', run: () => undefined }]);
    expect(menu.entries().map((e) => e.id)).toEqual(['a', 'b', 'm']);
    mode.destroy();
    expect(menu.entries().map((e) => e.id)).toEqual(['a', 'b']);

    menu.open(at);
    menu.setZone({ id: 'Z1', name: 'Example zone' });
    expect(menu.context()?.zone?.id).toBe('Z1');
    menu.run(menu.entries()[0]);
    expect(menu.context()).toBeNull();
    expect(ran[0].zone?.name).toBe('Example zone');
  });

  it('finds the home under a right-click, on the house, its halo or a rejected dot', () => {
    const asked: string[][] = [];
    const map = {
      getLayer: (id: string) => (id === 'listings-halo' ? undefined : {}),
      queryRenderedFeatures: (_p: unknown, o: { layers: string[] }) => { asked.push(o.layers); return [{ properties: { short_id: 'L-AB12', area: 'Solna' } }]; },
    };
    expect(listingAt(map as any, { x: 1, y: 2 })).toEqual({ short_id: 'L-AB12', area: 'Solna' });
    expect(asked[0]).toEqual(['listings-badge', 'listings', 'listings-rejected']);    // only the layers on the map, the badge too
    expect(listingAt({ ...map, queryRenderedFeatures: () => [] } as any, { x: 1, y: 2 })).toBeNull();
    expect(listingAt({ getLayer: () => undefined, queryRenderedFeatures: () => [] } as any, { x: 1, y: 2 })).toBeNull();
  });

  it('finds the service under a right-click on the POI layers, not their labels', () => {
    const asked: string[][] = [];
    const map = {
      getStyle: () => ({ layers: [{ id: 'listings' }, { id: 'poi-grocery' }, { id: 'poi-grocery-label' }, { id: 'poi-gym' }] }),
      queryRenderedFeatures: (_p: unknown, o: { layers: string[] }) => {
        asked.push(o.layers);
        return [{ geometry: { type: 'Point', coordinates: [18.07, 59.31] }, properties: { name: 'ICA Nära' }, layer: { id: 'poi-grocery' } }];
      },
    };
    expect(placeAt(map as any, { x: 1, y: 2 })).toEqual({ name: 'ICA Nära', kind: 'grocery', lat: 59.31, lon: 18.07 });
    expect(asked[0]).toEqual(['poi-grocery', 'poi-gym']);
    expect(placeAt({ ...map, queryRenderedFeatures: () => [] } as any, { x: 1, y: 2 })).toBeNull();
    expect(placeAt({ getStyle: () => ({ layers: [{ id: 'listings' }] }), queryRenderedFeatures: () => [] } as any, { x: 1, y: 2 })).toBeNull();
  });
});
