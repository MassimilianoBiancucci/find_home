import { TestBed } from '@angular/core/testing';
import { of } from 'rxjs';
import { describe, expect, it, vi } from 'vitest';
import { RecomputePlan } from '../models';
import { ApiService } from '../services/api.service';
import { RecomputeButton, planLines } from './recompute-button';

const PLAN: RecomputePlan = { scope: 'new', listings: 12, geocode: 1, analyses: 8, seconds: 12, resrobot: 0 };

describe('recompute button', () => {
  it('counts first, then recomputes the new listings only after the confirmation', () => {
    const api = { recomputePlan: vi.fn(() => of(PLAN)), recomputeAll: vi.fn(() => of({ running: true, phase: 'starting', done: 0, total: 0, analysed: 0, failed: 0 })) };
    TestBed.configureTestingModule({ imports: [RecomputeButton], providers: [{ provide: ApiService, useValue: api }] });
    const f = TestBed.createComponent(RecomputeButton);
    const started = vi.fn();
    f.componentInstance.started.subscribe(started);
    f.detectChanges();
    const el = f.nativeElement as HTMLElement;
    el.querySelector<HTMLButtonElement>('.fh-split > button')!.click();
    f.detectChanges();
    expect(api.recomputePlan).toHaveBeenCalledWith('new');
    expect(api.recomputeAll).not.toHaveBeenCalled();
    const dialog = el.querySelector('[role=dialog]')!;
    expect(dialog.textContent).toContain('12 listings scored');
    expect(dialog.textContent).toContain('8 house analyses');
    expect(dialog.textContent).toContain('0 ResRobot calls');
    [...dialog.querySelectorAll<HTMLButtonElement>('button')].find((b) => b.textContent?.trim() === 'Recompute')!.click();
    expect(api.recomputeAll).toHaveBeenCalledWith('new');
    expect(started).toHaveBeenCalled();
  });

  it('words the counts', () => {
    expect(planLines({ ...PLAN, analyses: 1, geocode: 0 })).toEqual(['12 listings scored', '1 house analysis (local, about 12 s)', '0 geocoder calls', '0 ResRobot calls']);
  });
});
