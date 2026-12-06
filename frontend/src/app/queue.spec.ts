import { describe, expect, it } from 'vitest';
import { QueueInfo, queueColour, queueNote, queueOf, queueText, queueTitle } from './queue';

const q = (over: Partial<QueueInfo>): QueueInfo => ({ site: 'bostadsformedlingen', place: 174, of: 174, registered: false,
  can_apply: false, reason: 'max_applications', checked_at: '2026-12-05T17:00:00Z', ...over });

describe('queue', () => {
  it('reads attributes.queue and shows the place out of the applicants', () => {
    expect(queueOf({ attributes: { queue: q({}) } })?.place).toBe(174);
    expect(queueOf({ attributes: {} })).toBeNull();
    expect(queueText(q({ place: 12, of: 40 }))).toBe('12/40');
    expect(queueText(null)).toBe('–');
  });

  it('colours registered violet, the first 3 green, the first tenth amber, the rest red', () => {
    expect(queueColour(q({ registered: true, place: 90 }))).toBe('#8a5cff');
    expect(queueColour(q({ place: 2, of: 300 }))).toBe('#1f9d55');
    expect(queueColour(q({ place: 25, of: 300 }))).toBe('#f59f00');
    expect(queueColour(q({ place: 174, of: 174 }))).toBe('#ff2d55');
    expect(queueColour(null)).toBeNull();
  });

  it('says why you cannot apply', () => {
    expect(queueNote(q({}))).toBe('3 at once');
    expect(queueNote(q({ reason: 'conditions' }))).toBe("can't apply");
    expect(queueNote(q({ registered: true, reason: 'registered' }))).toBe('registered');
    expect(queueNote(null)).toBe('not read yet');
    expect(queueTitle(q({}))).toContain('three registrations at once');
  });
});
