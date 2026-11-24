import { describe, expect, it } from 'vitest';
import { PipelineRun } from '../models';
import { updateTotals } from './update-all';

const run = (steps: PipelineRun['steps'], cost = 0): PipelineRun => ({ id: 'x', site_slug: 's', status: 'ok', started_at: '2026-01-01T00:00:00Z',
  steps: { ...steps, scan: { ...(steps.scan ?? { state: 'done' }), cost_usd: cost } } });

describe('update all totals', () => {
  it('adds up the sites: new homes, pages read, ads closed, routes, cost', () => {
    const t = updateTotals([
      run({ scan: { state: 'done', counts: { new: 4, details_read: 6, status_closed: 2 } }, routes: { state: 'done', counts: { done: 3 } } }),
      run({ scan: { state: 'done', counts: { new: 1 } }, details: { state: 'done', counts: { changed: 5, unchanged: 2 } },
            status: { state: 'done', counts: { changed: 3 } } }, 1.25),
    ]);
    expect(t).toEqual({ new: 5, read: 13, closed: 5, routed: 3, cost: 1.25 });
  });
});
