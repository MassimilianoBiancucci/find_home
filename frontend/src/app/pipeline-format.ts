import { PIPELINE_STEPS, PipelineRun, PipelineStepKey, PipelineStepRun, PipelineStepState } from './models';

/** Each step's name, colour (its box and its dot) and one line on what it does. */
export const STEP_INFO: Record<PipelineStepKey, { label: string; colour: string; what: string }> = {
  scan: { label: 'Scan', colour: '#c43dff', what: 'Find new and changed listings' },
  details: { label: 'Details', colour: '#6a5cff', what: 'Read the pages of new homes, and of homes missing data' },
  pets: { label: 'Pets', colour: '#ff6ad5', what: 'Pet policy from the stored descriptions' },
  status: { label: 'Status', colour: '#f07b00', what: 'Check which ads closed' },
  analysis: { label: 'Analysis', colour: '#0b9fb8', what: 'Walks and transit from the address (passing homes)' },
  routes: { label: 'Routes', colour: '#2f5fd0', what: 'Exact routes to your points for the best homes' },
  score: { label: 'Score', colour: '#1f9d55', what: 'Score every home of the update' },
};

export const STATE_LABEL: Record<PipelineStepState, string> = {
  waiting: 'waiting', off: 'off', running: 'running', done: 'done', skipped: 'nothing to do', failed: 'failed',
  cancelled: 'cancelled', not_run: 'not run',
};

/** The running step of a pipeline run, or null. */
export function runningStep(p: PipelineRun | null | undefined): PipelineStepKey | null {
  if (!p || p.status !== 'running') return null;
  return PIPELINE_STEPS.find((k) => p.steps[k]?.state === 'running') ?? null;
}

/** "12 new · 3 changed · $0.40" from a step's counts (only the meaningful ones, at most three). */
export function stepCounts(s: PipelineStepRun | undefined): string {
  const c = s?.counts ?? {};
  const keys: [string, string][] = [['new', 'new'], ['changed', 'changed'], ['seen', 'seen'], ['total', 'listings'],
    ['analysed', 'analysed'], ['done', 'routed'], ['calls', 'calls'], ['scored', 'scored'], ['listings', 'listings']];
  const out: string[] = [];
  for (const [k, label] of keys) if (typeof c[k] === 'number' && (c[k] || k === 'new')) out.push(`${c[k]} ${label}`);
  if (s?.cost_usd) out.push(`$${s.cost_usd.toFixed(2)}`);
  return out.slice(0, 3).join(' · ');
}

/** Elapsed or total time between two instants (to: now when unset), as "2 min 05 s". */
export function elapsed(from?: string | null, to?: string | null): string {
  if (!from) return '';
  const s = Math.max(0, Math.round(((to ? Date.parse(to) : Date.now()) - Date.parse(from)) / 1000));
  return s < 60 ? `${s} s` : `${Math.floor(s / 60)} min ${String(s % 60).padStart(2, '0')} s`;
}

/** The pipeline's total cost (its agent steps). */
export function pipelineCost(p: PipelineRun | null | undefined): number {
  return PIPELINE_STEPS.reduce((t, k) => t + (p?.steps[k]?.cost_usd ?? 0), 0);
}
