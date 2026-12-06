import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { ProbeLeg } from '../models';
import { LegBadge, legMode, legTitle } from './leg-badge';
import { GLYPHS } from './map-icons';

const leg = (over: Partial<ProbeLeg>): ProbeLeg => ({ mode: 'metro', line: '17', direction: 'Åkeshov', minutes: 12, color: '#4ba946',
  from: { name: 'Skarpnäck', lat: 59.27, lon: 18.13, time: '2026-12-05T08:12:00' }, to: { name: 'T-Centralen', lat: 59.33, lon: 18.06, time: '08:24' },
  path: [], ...over });

describe('fh-leg-badge', () => {
  it('names every vehicle and has a glyph for it', () => {
    for (const m of ['metro', 'commuter_rail', 'local_rail', 'train', 'tram', 'bus', 'ferry', 'walk', 'transit', 'unknown']) {
      expect(GLYPHS[legMode(m).glyph], m).toBeTruthy();
    }
    expect(legMode('commuter_rail').label).toContain('pendeltåg');
  });

  it('says the vehicle, line, direction, stops, times and what the colour is', () => {
    const t = legTitle(leg({}));
    expect(t).toContain('Metro (tunnelbana) line 17 towards Åkeshov · 12 min on board');
    expect(t).toContain('Skarpnäck 08:12 → T-Centralen 08:24');
    expect(t).toContain("line's own colour");
    expect(legTitle(leg({ mode: 'walk', line: null, minutes: 4, distance_m: 310.4 }))).toBe('Walk · 4 min · 310 m\nSkarpnäck → T-Centralen');
  });

  it('shows the glyph, the line and the minutes in the line colour; a walk shows only its minutes', () => {
    const f = TestBed.createComponent(LegBadge);
    f.componentRef.setInput('leg', leg({}));
    f.detectChanges();
    const el = (f.nativeElement as HTMLElement).querySelector('.fh-leg') as HTMLElement;
    expect(el.textContent?.trim()).toBe('17 12′');
    expect(el.querySelector('svg path')?.getAttribute('d')).toBe(GLYPHS['metro'].d);
    expect(el.style.background).toContain('rgb(75, 169, 70)');
    f.componentRef.setInput('leg', leg({ mode: 'walk', line: null, minutes: 4 }));
    f.detectChanges();
    expect(el.textContent?.trim()).toBe('4′');
    expect(el.classList.contains('walk')).toBe(true);
    TestBed.resetTestingModule();
  });
});
