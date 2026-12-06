import { GLYPHS } from '../components/map-icons';
import { legMode } from '../components/leg-badge';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const hhmm = (t: unknown) => (typeof t === 'string' ? (t.match(/(\d{2}:\d{2})/)?.[1] ?? '') : '');
const icon = (glyph: string) => {
  const g = GLYPHS[glyph] ?? GLYPHS['dot'];
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${g.d}" fill="${g.fill ? 'currentColor' : 'none'}" stroke="currentColor"`
    + ` stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
};

/**
 * The card a route leg shows on the house map (properties of transitFeatures): a header in the line's colour with the
 * vehicle's symbol and line, the stops with their times, direction and minutes, and the trip it belongs to.
 */
export function routePopup(p: Record<string, any>): HTMLElement {
  const m = legMode(p['mode']);
  const walk = p['mode'] === 'walk';
  const colour = walk ? '#6b6b78' : p['colour'] || '#607d8b';
  const head = walk ? 'Walk' : `${esc(m.label)}${p['line'] ? ` <b>${esc(p['line'])}</b>` : ''}`;
  const mins = p['minutes'] != null ? `${p['minutes']} min${walk ? '' : ' on board'}` : '';
  const metres = walk && p['distance_m'] ? ` · ${Math.round(+p['distance_m'])} m` : '';
  const from = `${esc(p['from'])}${hhmm(p['from_time']) ? ` <span class="t">${hhmm(p['from_time'])}</span>` : ''}`;
  const to = `${esc(p['to'])}${hhmm(p['to_time']) ? ` <span class="t">${hhmm(p['to_time'])}</span>` : ''}`;
  const trip = `${esc(p['trip_label'])}${p['trip_minutes'] != null ? ` · ${Math.round(+p['trip_minutes'])} min` : ''}`
    + `${p['transfers'] != null && !walk ? ` · ${p['transfers']} change${p['transfers'] === 1 ? '' : 's'}` : ''}`;
  const el = document.createElement('div');
  el.className = 'fh-rp';
  el.innerHTML = `
    <div class="fh-rp-head" style="background:${esc(colour)}">${icon(m.glyph)}<span>${head}</span>${mins ? `<span class="fh-rp-min">${mins}</span>` : ''}</div>
    <div class="fh-rp-body">
      <div class="fh-rp-stop"><i class="a"></i>${from}</div>
      <div class="fh-rp-stop"><i class="b"></i>${to}</div>
      ${p['direction'] && !walk ? `<div class="fh-rp-dir">towards ${esc(p['direction'])}</div>` : ''}
      ${metres ? `<div class="fh-rp-dir">${metres.slice(3)}</div>` : ''}
      ${!walk && p['drawn'] === 'street' ? `<div class="fh-rp-warn">drawn along the streets, stop to stop (approximate): the line's own track has gaps in the transit layer</div>` : ''}
      ${p['drawn'] === 'straight' ? `<div class="fh-rp-warn">drawn straight between the stops: no track or street to follow</div>` : ''}
      <div class="fh-rp-trip"><span>${trip}</span><span class="fh-rp-hint">click: zoom to the trip</span></div>
    </div>`;
  return el;
}

const TONE_CSS: Record<string, string> = { good: '#2fbf71', neutral: '#e0b23a', bad: '#ef5350' };

/**
 * The card a walk to a service shows on the house map (properties of houseMapFeatures' walks): a header in the set's
 * colour with the walking symbol and the minutes in the walk's tone, the target, the distance and the choice nearby.
 */
export function walkPopup(p: Record<string, any>): HTMLElement {
  const colour = p['colour'] || '#607d8b';
  const tone = TONE_CSS[p['tone']] ?? '#cccccc';
  const near = p['count'] != null && p['within'] != null
    ? `${p['count']} within ${p['within']} min${p['nearby'] > 1 ? ` · ${p['nearby']} shown on the map` : ''}` : '';
  const el = document.createElement('div');
  el.className = 'fh-rp';
  el.innerHTML = `
    <div class="fh-rp-head" style="background:${esc(colour)}">${icon('walk')}<span>Walk to <b>${esc(p['label'])}</b></span>`
    + `<span class="fh-rp-min fh-rp-tone" style="--tone:${tone}">${p['minutes'] != null ? `${p['minutes']} min` : ''}</span></div>
    <div class="fh-rp-body">
      <div class="fh-rp-stop"><i class="a"></i>This home</div>
      <div class="fh-rp-stop"><i class="b"></i>${esc(p['name'] || 'the nearest ' + p['label'])}</div>
      ${p['metres'] ? `<div class="fh-rp-dir">${Math.round(+p['metres'])} m along the streets</div>` : ''}
      <div class="fh-rp-trip"><span>${esc(near)}</span><span class="fh-rp-hint">click: zoom to the walk</span></div>
    </div>`;
  return el;
}
