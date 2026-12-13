import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { describe, expect, it } from 'vitest';
import { Listing } from '../models';
import { ListingCard } from './listing-card';

const home = { short_id: 'L-TEST', title: 'Exempelgatan 1', area: 'Exempelby', rent_sek: 9000, rooms_rok: 2, size_m2: 50,
  pet_status: 'ask', status: 'new', photo_urls: [], floorplan_urls: [], first_seen_at: '2026-11-01T00:00:00Z', score: 0.8,
  rejected_by: [], lat: null, lon: null } as unknown as Listing;

describe('fh-listing-card', () => {
  it('shows the home at a glance, and nothing without a home', () => {
    TestBed.configureTestingModule({ imports: [ListingCard], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(ListingCard);
    f.componentRef.setInput('listing', home);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.textContent).toContain('L-TEST');
    expect(el.textContent).toContain('Exempelgatan 1');
    expect(el.querySelector('.fh-lc-table')).toBeTruthy();
    expect(el.querySelector('.fh-lc-tiles')?.children.length).toBe(4);
    f.componentRef.setInput('listing', null);
    f.detectChanges();
    expect(el.querySelector('.fh-lc-table')).toBeNull();
  });

  it('shows your queue place when the update read it, and no queue chip otherwise', () => {
    TestBed.configureTestingModule({ imports: [ListingCard], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(ListingCard);
    f.componentRef.setInput('listing', home);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.fh-lc-queue')).toBeNull();
    const queue = { site: 'bostadsformedlingen', place: 5, of: 6, registered: false, can_apply: true, reason: 'open',
      checked_at: '2026-12-05T18:00:00Z' };
    f.componentRef.setInput('listing', { ...home, attributes: { queue } });
    f.detectChanges();
    const chip = el.querySelector('.fh-lc-queue') as HTMLElement;
    expect(chip.textContent?.trim()).toBe('queue 5/6 · can apply');
    expect(chip.title).toContain('Place 5/6');
  });

  it('shows the building age as a chip when the build year is known', () => {
    TestBed.configureTestingModule({ imports: [ListingCard], providers: [provideHttpClient(), provideHttpClientTesting()] });
    const f = TestBed.createComponent(ListingCard);
    f.componentRef.setInput('listing', home);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    expect(el.querySelector('.fh-lc-age')).toBeNull();
    f.componentRef.setInput('listing', { ...home, build_year: 1932, building_age: 'pre_war' });
    f.detectChanges();
    const chip = el.querySelector('.fh-lc-age') as HTMLElement;
    expect(chip.textContent?.trim()).toBe('pre-war');
    expect(chip.title).toContain('funkis');
  });
});
