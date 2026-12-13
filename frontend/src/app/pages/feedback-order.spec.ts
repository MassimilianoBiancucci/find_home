import { describe, expect, it } from 'vitest';
import { chanceTitle, orderByChance } from './feedback-order';

const TAGS = ['too_far', 'noisy', 'too_small', 'unfurnished', 'no_pets'].map((key) => ({ key }));

describe('Feedback tags by chance', () => {
  it('puts the auto tags first, then the likely ones, the never seen in config order, the ruled out last', () => {
    const order = orderByChance(TAGS, { no_pets: true, unfurnished: false }, { noisy: 0.2, too_small: 0.6 });
    expect(order.map((t) => t.key)).toEqual(['no_pets', 'too_small', 'noisy', 'too_far', 'unfurnished']);
    expect(orderByChance(TAGS, null, null).map((t) => t.key)).toEqual(TAGS.map((t) => t.key));   // nothing known: as configured
  });

  it('says why a chip sits where it does', () => {
    expect(chanceTitle('too_small', {}, { too_small: 0.62 })).toBe('62 % of the similar homes you tagged carry it');
    expect(chanceTitle('no_pets', { no_pets: true }, null)).toContain('Ticked');
    expect(chanceTitle('unfurnished', { unfurnished: false }, null)).toContain('Ruled out');
    expect(chanceTitle('too_far', {}, {})).toBe('');
  });
});
