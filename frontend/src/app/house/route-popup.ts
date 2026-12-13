import { GLYPHS } from '../components/map-icons';

const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);
const icon = (glyph: string) => {
  const g = GLYPHS[glyph] ?? GLYPHS['dot'];
  return `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${g.d}" fill="${g.fill ? 'currentColor' : 'none'}" stroke="currentColor"`
    + ` stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
};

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
