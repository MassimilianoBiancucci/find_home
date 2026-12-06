import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { ProbeLeg } from '../models';
import { GLYPHS } from './map-icons';

/** A trip leg's vehicle: its label and the map's glyph (map-icons.ts). Modes come from ResRobot's catCode
 *  (providers/resrobot.py) and the saved transit lines. */
export const LEG_MODES: Record<string, { label: string; glyph: string }> = {
  metro: { label: 'Metro (tunnelbana)', glyph: 'metro' },
  commuter_rail: { label: 'Commuter train (pendeltåg)', glyph: 'train' },
  local_rail: { label: 'Local train (lokaltåg)', glyph: 'train' },
  train: { label: 'Train', glyph: 'train' },
  tram: { label: 'Tram (spårväg / tvärbana)', glyph: 'tram' },
  bus: { label: 'Bus', glyph: 'bus' },
  ferry: { label: 'Ferry', glyph: 'ferry' },
  walk: { label: 'Walk', glyph: 'walk' },
  transit: { label: 'Public transport', glyph: 'dot' },
};
export const legMode = (mode: string | null | undefined) => LEG_MODES[mode ?? ''] ?? LEG_MODES['transit'];

const hhmm = (t: string | null | undefined) => (t ? (t.match(/(\d{2}:\d{2})/)?.[1] ?? t) : '');

/** The tooltip: vehicle, line, direction, where and when it boards and alights, minutes, and what the colour is. */
export function legTitle(g: ProbeLeg): string {
  const m = legMode(g.mode);
  if (g.mode === 'walk') {
    return `Walk${g.minutes ? ` · ${g.minutes} min` : ''}${g.distance_m ? ` · ${Math.round(g.distance_m)} m` : ''}`
      + `\n${g.from.name ?? ''} → ${g.to.name ?? ''}`;
  }
  const line = g.line ? ` line ${g.line}` : '';
  const towards = g.direction ? ` towards ${g.direction}` : '';
  const from = [g.from.name, hhmm(g.from.time)].filter(Boolean).join(' ');
  const to = [g.to.name, hhmm(g.to.time)].filter(Boolean).join(' ');
  return `${m.label}${line}${towards}${g.minutes ? ` · ${g.minutes} min on board` : ''}\n${from} → ${to}`
    + `\nColour: the line's own colour (SL's lines; a mode's default when the line is unknown)`;
}

/** One leg of a computed itinerary: the vehicle's glyph, the line and the minutes, in the line's colour. */
@Component({
  selector: 'fh-leg-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
    <span class="fh-leg" [class.walk]="leg().mode === 'walk'" [style.background]="leg().mode === 'walk' ? null : (leg().color ?? '#607d8b')"
      [title]="title()" [attr.aria-label]="title()">
      <svg class="fh-leg-ico" viewBox="0 0 24 24" aria-hidden="true"><path [attr.d]="glyph().d" [attr.fill]="glyph().fill ? 'currentColor' : 'none'"
        stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" /></svg>
      {{ leg().mode === 'walk' ? '' : (leg().line ?? '') }}{{ leg().minutes ? ' ' + leg().minutes + '′' : '' }}</span>`,
})
export class LegBadge {
  readonly leg = input.required<ProbeLeg>();
  protected glyph = computed(() => GLYPHS[legMode(this.leg().mode).glyph] ?? GLYPHS['dot']);
  protected title = computed(() => legTitle(this.leg()));
}
