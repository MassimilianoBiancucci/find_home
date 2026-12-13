/** Small display helpers shared by the pages. */
export const fmtKr = (v?: number | null) => (v == null ? '?' : `${Math.round(v).toLocaleString('sv-SE')} kr`);
export const fmtNum = (v?: number | null, unit = '') => (v == null ? '?' : `${+Number(v).toFixed(1)}${unit}`);
/** The furnishing tag: "furnished", "unfurnished", the site's own words in between ("delvis möblerad"), or null. */
export const furnishing = (l: { furnished?: boolean | null; attributes?: Record<string, unknown> | null }) =>
  l.furnished === true ? 'furnished' : l.furnished === false ? 'unfurnished'
    : l.attributes?.['furnishing_raw'] ? String(l.attributes['furnishing_raw']).toLowerCase() : null;
/** The building's age class (the API's `building_age`, domain/building.py) in estate-agent terms, with its colour and
 *  the Stockholm era of the year on hover; null without a build year. */
const AGE: Record<string, { label: string; colour: string; span: string }> = {
  pre_war: { label: 'pre-war', colour: '#c9963f', span: 'built before 1940' },
  post_war: { label: 'post-war', colour: '#8f9bb3', span: 'built 1940–1975' },
  modern: { label: 'modern', colour: '#3aa0ff', span: 'built 1976 or later' },
  new_build: { label: 'new build', colour: '#1fbf8f', span: 'built in the last 5 years' },
};
const era = (y: number) => y <= 1929 ? 'sekelskifte and 1920s classicism' : y <= 1949 ? 'funkis' : y <= 1964 ? 'folkhem'
  : y <= 1975 ? 'miljonprogrammet' : y <= 1999 ? 'late 20th century' : '21st century';
export const buildingAge = (l: { build_year?: number | null; building_age?: string | null }) => {
  const a = l.building_age ? AGE[l.building_age] : undefined;
  return a && l.build_year
    ? { key: l.building_age as string, label: a.label, colour: a.colour,
        title: `Built ${l.build_year}: ${a.label} (${a.span}), ${era(l.build_year)} era` }
    : null;
};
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
