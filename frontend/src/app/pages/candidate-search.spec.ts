import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Listing } from '../models';
import { ApiService } from '../services/api.service';
import { CandidateFiltersStore } from './candidate-filters';
import { CandidateSearch, homeHits, pieces, placeHits, searchRows } from './candidate-search';

const home = (short_id: string, address_raw: string, area: string, score: number, more = {}) =>
  ({ short_id, address_raw, area, score, photo_urls: [], ...more }) as unknown as Listing;
const ROWS = [
  home('L-AAA1', 'Exempelgatan 3', 'Södermalm', 0.6),
  home('L-BBB2', 'Påhittade vägen 9', 'Södermalm', 0.8, { found_on: ['qasa'], description_excerpt: 'Ljus lägenhet med balkong' }),
  home('L-CCC3', 'Södra gatan 1', 'Exempelby', 0.7, { zone_name: 'Exempelby norra' }),
];
const ids = (l: Listing[]) => l.map((x) => x.short_id);

describe('candidates search', () => {
  beforeEach(() => localStorage.clear());

  it('needs every word, ignores case and accents, and reads the ad text only when asked', () => {
    expect(ids(searchRows(ROWS, 'SODERM'))).toEqual(['L-AAA1', 'L-BBB2']);
    expect(ids(searchRows(ROWS, 'södermalm qasa'))).toEqual(['L-BBB2']);
    expect(ids(searchRows(ROWS, 'ccc3'))).toEqual(['L-CCC3']);
    expect(searchRows(ROWS, 'balkong')).toEqual([]);
    expect(ids(searchRows(ROWS, 'balkong', true))).toEqual(['L-BBB2']);
    expect(searchRows(ROWS, '  ')).toBe(ROWS);
  });

  it('suggests areas with their homes and ranks an id or address start before the score', () => {
    expect(placeHits(ROWS, 'sod')).toEqual([{ name: 'Södermalm', n: 2 }]);
    expect(placeHits(ROWS, '')[0]).toEqual({ name: 'Södermalm', n: 2 });
    expect(ids(homeHits(searchRows(ROWS, 'sod'), 'sod'))).toEqual(['L-CCC3', 'L-BBB2', 'L-AAA1']);
    expect(pieces('Södermalm', 'der').filter((p) => p.hit).map((p) => p.t)).toEqual(['der']);
  });

  it('follows every character, suggests hidden homes from the server, and takes a suggestion by click or keyboard', async () => {
    const api = { searchListings: vi.fn(() => of({ items: [
      { short_id: 'L-AAA1', address_raw: 'Exempelgatan 3', area: 'Södermalm', status: 'new', ad_open: true },
      { short_id: 'L-ZZZ9', address_raw: 'Stängda gatan 2', area: 'Södermalm', status: 'new', ad_open: false }] })) };
    TestBed.configureTestingModule({ imports: [CandidateSearch], providers: [{ provide: ApiService, useValue: api }] });
    const f = TestBed.createComponent(CandidateSearch), fs = TestBed.inject(CandidateFiltersStore), opened: string[] = [];
    f.componentRef.setInput('pool', ROWS); f.componentRef.setInput('shown', 2);
    f.componentInstance.openHome.subscribe((id) => opened.push(id));
    f.detectChanges();
    const el = f.nativeElement as HTMLElement, box = el.querySelector('input')!;
    const type = (v: string) => { box.value = v; box.dispatchEvent(new Event('input')); f.detectChanges(); };
    const press = (key: string) => { box.dispatchEvent(new KeyboardEvent('keydown', { key })); f.detectChanges(); };
    type('s');
    expect(fs.search()).toBe('s');                                       // no Enter, no wait
    type('sod');
    await new Promise((r) => setTimeout(r, 90));
    f.detectChanges();
    expect(api.searchListings).toHaveBeenLastCalledWith('sod');
    expect(el.querySelector('.fh-sb-row.off')!.textContent).toContain('L-ZZZ9');
    expect(el.querySelectorAll('.fh-sb-row.off').length).toBe(1);        // the one already in the list is not repeated
    expect(el.querySelector('.fh-sb-row.off')!.textContent).toContain('ad closed');
    el.querySelector<HTMLButtonElement>('.fh-sb-chip.area')!.click(); f.detectChanges();
    expect(fs.search()).toBe('Södermalm');
    expect(el.querySelector('.fh-sb-list')).toBeNull();
    type('sod'); press('ArrowDown'); press('ArrowDown'); press('Enter');  // the area, then the first home
    expect(opened).toEqual(['L-CCC3']);
    press('Escape');
    expect(fs.search()).toBe('');
    type('zzz'); type('');
    expect(el.querySelector('.fh-sb-chips')!.textContent).toContain('sod');   // remembered
  });
});
