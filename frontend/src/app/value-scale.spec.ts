import { describe, expect, it } from 'vitest';
import { ScaleField, rateMoveIn, moveInDate, rateValue, valueOf } from './value-scale';

const rent: ScaleField = { better: 'low', limit: 13000, ideal: 9750, limit_key: null, ideal_key: null,
  values: [8000, 9000, 10000, 11000, 12000, 12500] };
const size: ScaleField = { better: 'high', limit: 35, ideal: 55, limit_key: null, ideal_key: null, values: [35, 40, 45, 50, 60, 75] };

describe('value colours', () => {
  it('rates by percentile among the listings in the running and by your targets', () => {
    expect(rateValue(8500, 'rent_sek', rent)!.colour).toBe('var(--fh-good)');      // cheap and under the ideal
    expect(rateValue(12800, 'rent_sek', rent)!.colour).toBe('var(--fh-bad)');      // dearest, near the max
    expect(rateValue(14000, 'rent_sek', rent)!.score).toBe(0);                     // past your max
    expect(rateValue(14000, 'rent_sek', rent)!.title).toContain('past your limit');
    expect(rateValue(60, 'size_m2', size)!.colour).toBe('var(--fh-good)');
    expect(rateValue(30, 'size_m2', size)!.score).toBe(0);                         // below your minimum
    expect(rateValue(null, 'size_m2', size)).toBeNull();
    expect(rateValue(5, 'size_m2', { ...size, values: [] })).toBeNull();
  });

  it('uses the percentile alone when there is no target, and derives rent per m²', () => {
    const perM2: ScaleField = { better: 'low', limit: null, ideal: null, limit_key: null, ideal_key: null, values: [150, 200, 250, 300] };
    expect(rateValue(150, 'rent_per_m2', perM2)!.score).toBeCloseTo(0.875);
    expect(valueOf({ rent_sek: 10000, size_m2: 50, rooms_rok: 2 }, 'rent_per_m2')).toBe(200);
    expect(valueOf({ rent_sek: 10000, size_m2: null, rooms_rok: 2 }, 'rent_per_m2')).toBeNull();
  });
});

describe('rateMoveIn', () => {
  const w = { from: '2030-03-01', to: '2030-06-30' };
  it('is green inside the window, amber before it, red after it', () => {
    expect(rateMoveIn('2030-04-15', w)?.colour).toBe('var(--fh-good)');
    expect(rateMoveIn('2030-06-30', w)?.colour).toBe('var(--fh-good)');
    expect(rateMoveIn('2030-02-01', w)?.colour).toBe('var(--fh-mid)');
    expect(rateMoveIn('2030-07-01', w)?.colour).toBe('var(--fh-bad)');
  });
  it('is red more than slack_days before the window, amber within the slack', () => {
    const ws = { ...w, slack_days: 30 };
    expect(rateMoveIn('2030-01-30', ws)?.colour).toBe('var(--fh-mid)');   // exactly from − 30 days: kept
    expect(rateMoveIn('2030-01-29', ws)?.colour).toBe('var(--fh-bad)');
    expect(rateMoveIn('2030-01-29', ws)?.title).toContain('move_in_from_slack_days');
  });
  it('takes a home available now as today, whatever date is stored', () => {
    const today = new Date().toLocaleDateString('sv-SE');
    expect(moveInDate({ available_from: '2020-01-01', move_in_now: true })).toBe(today);
    expect(moveInDate({ available_from: null, move_in_now: true })).toBe(today);
    expect(moveInDate({ available_from: '2030-04-15', move_in_now: false })).toBe('2030-04-15');
    expect(moveInDate({ available_from: null })).toBeNull();
  });
  it('has no colour without a date or a window', () => {
    expect(rateMoveIn(null, w)).toBeNull();
    expect(rateMoveIn('2030-04-15', { from: null, to: null })).toBeNull();
    expect(rateMoveIn('2030-04-15', undefined)).toBeNull();
  });
});
