import { Listing } from './models';

/** Your place in a site's queue for a home (attributes.queue): Bostadsförmedlingen's status step reads it logged in. */
export interface QueueInfo {
  site: string; place: number | null; of: number | null; registered: boolean; can_apply: boolean;
  /** registered | open | max_applications (your three registrations at once) | conditions (this home's) */
  reason: string | null; queue_since?: string | null; checked_at: string;
}

export const queueOf = (l: Pick<Listing, 'attributes'>): QueueInfo | null =>
  ((l.attributes ?? {}) as Record<string, unknown>)['queue'] as QueueInfo | null ?? null;

export const queueText = (q: QueueInfo | null): string => (q?.place != null && q.of != null ? `${q.place}/${q.of}` : '–');

/** Violet once you registered; else green in the first 3, amber within the first tenth, red beyond. */
export function queueColour(q: QueueInfo | null): string | null {
  if (!q || q.place == null || q.of == null) return null;
  if (q.registered) return '#8a5cff';
  if (q.place <= 3) return '#1f9d55';
  return q.place <= Math.max(3, Math.ceil(q.of * 0.1)) ? '#f59f00' : '#ff2d55';
}

const REASON: Record<string, string> = {
  registered: 'you registered interest', open: 'you can register interest',
  max_applications: 'you cannot register: you already have three registrations at once (every listing until one ends)',
  conditions: "you cannot register: this home's conditions (income, age, household …)",
};

/** One short line under the value, and the tooltip. */
export const queueNote = (q: QueueInfo | null): string =>
  !q ? 'not read yet' : q.registered ? 'registered' : q.can_apply ? 'can apply' : q.reason === 'max_applications' ? '3 at once' : "can't apply";

export function queueTitle(q: QueueInfo | null): string {
  if (!q) return 'Your place in the queue: not read yet. The Bostadsförmedlingen update reads it when Chrome is logged in to bostad.stockholm.se.';
  const when = new Date(q.checked_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return `Place ${queueText(q)} by queue time among those who registered · ${REASON[q.reason ?? ''] ?? q.reason ?? ''}`
    + `${q.queue_since ? ` · your queue time from ${q.queue_since}` : ''} · read ${when}`;
}
