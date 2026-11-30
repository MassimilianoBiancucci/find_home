/** Small display helpers shared by the pages. */
export const fmtKr = (v?: number | null) => (v == null ? '?' : `${Math.round(v).toLocaleString('sv-SE')} kr`);
export const fmtNum = (v?: number | null, unit = '') => (v == null ? '?' : `${+Number(v).toFixed(1)}${unit}`);
/** The furnishing tag: "furnished", "unfurnished", the site's own words in between ("delvis möblerad"), or null. */
export const furnishing = (l: { furnished?: boolean | null; attributes?: Record<string, unknown> | null }) =>
  l.furnished === true ? 'furnished' : l.furnished === false ? 'unfurnished'
    : l.attributes?.['furnishing_raw'] ? String(l.attributes['furnishing_raw']).toLowerCase() : null;
export const fmtScore = (v?: number | null) => (v == null ? '–' : Number(v).toFixed(2));
export const petClass = (p: string) =>
  ({ yes: 'text-bg-success', ask: 'text-bg-warning', unknown: 'text-bg-secondary', no: 'text-bg-danger', conflict: 'fh-pet-conflict' } as Record<string, string>)[p]
  ?? 'text-bg-secondary';
/** One-letter mark of who set the pet status (U you · A agent · S site · K keyword rules). */
export const petSourceMark = (s?: string | null) => (s ? ({ user: 'U', agent: 'A', site: 'S', keywords: 'K' } as Record<string, string>)[s] ?? '' : '');
export const petSourceLabel = (s?: string | null) =>
  s ? ({ user: 'your answer', agent: 'the agent\'s check', site: 'the site\'s own field', keywords: 'the wording rules' } as Record<string, string>)[s] ?? s : 'no source';
export const scoreColor = (v?: number | null) =>
  v == null ? 'var(--fh-muted)' : v >= 0.75 ? 'var(--fh-good)' : v >= 0.5 ? 'var(--fh-mid)' : 'var(--fh-bad)';

/** Walking minutes → tone: green up to `green`, yellow up to `yellow`, red above (zone.yaml walk_colours). */
export const walkTone = (min: number | null | undefined, c: { green: number; yellow: number } = { green: 5, yellow: 10 }) =>
  min == null ? 'bad' : min <= c.green ? 'good' : min <= c.yellow ? 'neutral' : 'bad';
/** CSS colour of a tone. */
export const toneColor = (t: string) => ({ good: 'var(--fh-good)', neutral: 'var(--fh-mid)', bad: 'var(--fh-bad)' } as Record<string, string>)[t] ?? 'var(--fh-muted)';
