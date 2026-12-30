import { ChangeDetectionStrategy, Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DecimalPipe } from '@angular/common';
import { LegBadge, legMode } from '../components/leg-badge';
import { HouseTrip, ProbeLeg, TripOption } from '../models';
import { HouseTravelStore } from './house-travel.store';

/** "08:02" from "08:02", "08:02:00" or an ISO time; '' when unknown. */
export const hhmm = (t: string | null | undefined): string => (t ? (t.match(/(\d{2}:\d{2})/)?.[1] ?? '') : '');

/** How a ride is drawn on the map when not along its line's own track: a note for the reader; '' for a ride on its track
 *  and for a walk. */
export function drawnNote(g: ProbeLeg): string {
  if (g.mode === 'walk' || g.on_track) return '';
  return g.on_street ? 'drawn along the streets, stop to stop (approximate)' : 'drawn straight between the stops';
}

/**
 * A route unfolded in the Routes card: the departures ResRobot gave around the slot's time (when it gave more than
 * one), to step through with ‹ › or pick by time (after the last one › asks whether to search for later ones, one
 * ResRobot call), and the picked one ride by ride: each stop with its time, the
 * vehicle and line in the line's colour, the direction and the minutes, and how the map draws it. Hovering a ride
 * edges it on the map; a click zooms the map to it. The picked departure is what the maps draw.
 */
@Component({
  selector: 'fh-route-detail',
  imports: [DecimalPipe, LegBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  @let t = trip();
  @let opts = options();
  <div class="fh-rd" (click)="$event.stopPropagation()">
    @if (opts.length > 1 || canExtend()) {
      <div class="fh-rd-nav" role="group" aria-label="Departures">
        <button type="button" class="fh-rd-arrow" [disabled]="at() === 0" (click)="go(at() - 1)" aria-label="Earlier departure">‹</button>
        <div class="fh-rd-deps">
          @for (o of opts; track $index) {
            <button type="button" class="fh-rd-dep" [class.on]="$index === at()" [class.chosen]="$index === t.chosen"
              [attr.aria-pressed]="$index === at()" (click)="go($index)" [title]="depTitle(o, $index)">{{ hhmm(o.depart) || '—' }}</button>
          } @empty { <span class="fh-rd-dep on">{{ hhmm(t.depart) || '—' }}</span> }
        </div>
        @if (atEnd()) {
          <button type="button" class="fh-rd-arrow more" [disabled]="!canExtend() || !!store.extending()" [attr.aria-expanded]="asking()" (click)="ask()"
            aria-label="Search for later departures" title="The last departure loaded: search for later ones">
            @if (loading()) { <span class="spinner-border spinner-border-sm"></span> } @else { › }</button>
        } @else {
          <button type="button" class="fh-rd-arrow" (click)="go(at() + 1)" aria-label="Later departure">›</button>
        }
        @if (asking()) {
          <div class="fh-rd-ask" role="dialog" aria-label="Search for later departures" (keydown.escape)="$event.stopPropagation(); asking.set(false)">
            <b>No later departures loaded</b>
            <div>Search for the next ones after {{ hhmm(lastDepart()) }}? This uses <b>1 API call</b> (ResRobot).</div>
            <div class="fh-rd-ask-acts">
              <button type="button" class="fh-btn-ghost" (click)="asking.set(false)">Cancel</button>
              <button type="button" class="fh-btn-glow" (click)="search()">Search · 1 API call</button>
            </div>
          </div>
        }
      </div>
      @if (message()) { <div class="fh-rd-note mb-1" role="status">{{ message() }}</div> }
    }
    <div class="fh-rd-sum">
      @if (t.depart || t.arrive) { <b>{{ hhmm(t.depart) }} → {{ hhmm(t.arrive) }}</b> }
      @if (t.minutes != null) { <span>{{ t.minutes | number: '1.0-0' }} min</span> }
      @if (t.transfers != null) { <span>{{ t.transfers }} change{{ t.transfers === 1 ? '' : 's' }}</span> }
      @if (opts.length > 1) {
        <span class="fh-rd-of">{{ at() + 1 }} of {{ opts.length }}</span>
        @if (at() === t.chosen) { <span class="fh-rd-tag" title="The departure the slot asks for: its minutes are the ones the scores use">scored</span> }
      }
    </div>
    <ol class="fh-rd-legs">
      @for (g of t.legs; track $index) {
        <li class="fh-rd-leg" [class.walk]="g.mode === 'walk'" [class.hot]="hotLeg() === $index" [style.--c]="colour(g)"
          (mouseenter)="hover($index)" (mouseleave)="store.hoverLeg.set(null)" (click)="store.focusOn(t.point_id, $index)"
          title="Click: zoom the map to this ride">
          <div class="fh-rd-stop"><span class="fh-rd-t">{{ hhmm(g.from.time) }}</span><i></i>
            <span class="fh-rd-name">{{ g.from.name || ($first ? start() : '') }}</span></div>
          <div class="fh-rd-ride">
            <fh-leg-badge [leg]="g" />
            <span>{{ ride(g) }}</span>
            @if (drawnNote(g); as n) { <span class="fh-rd-warn">{{ n }}</span> }
          </div>
        </li>
      }
      @if (t.legs.length) {
        @let last = t.legs[t.legs.length - 1];
        <li class="fh-rd-end"><div class="fh-rd-stop"><span class="fh-rd-t">{{ hhmm(last.to.time) }}</span><i></i>
          <span class="fh-rd-name">{{ last.to.name || end() }}</span></div></li>
      }
    </ol>
    @if (!opts.length && t.legs.length) {
      <div class="fh-rd-note">One departure stored with this route (saved before the others were kept): "Get the other departures" above asks ResRobot again, one call per route.</div>
    }
  </div>`,
  styles: [`
    .fh-rd { margin: 8px 0 2px; padding: 8px 10px; border-radius: 12px; cursor: default; background: var(--fh-sub);
      border: 1px solid var(--bs-border-color); box-shadow: 0 0 0 1px rgba(196, 61, 255, .10), 0 6px 18px -10px rgba(196, 61, 255, .6); }
    .fh-rd-nav { position: relative; display: flex; align-items: center; gap: 6px; margin-bottom: 6px; }
    .fh-rd-arrow { flex: none; width: 26px; height: 26px; border-radius: 999px; border: 1px solid var(--bs-border-color);
      background: var(--bs-body-bg); color: var(--bs-emphasis-color); font-size: 1rem; line-height: 1; padding: 0; }
    .fh-rd-arrow:not(:disabled):hover { box-shadow: 0 0 0 2px rgba(196, 61, 255, .25), 0 0 12px -2px rgba(196, 61, 255, .8); }
    .fh-rd-arrow:disabled { opacity: .35; }
    .fh-rd-arrow.more { border-color: #ffb020; background: #ffb020; color: #1b1206; font-weight: 700; box-shadow: 0 0 10px -1px #ffb020; }
    .fh-rd-arrow.more:not(:disabled):hover { box-shadow: 0 0 0 2px rgba(255, 176, 32, .3), 0 0 16px 0 #ffb020; }
    .fh-rd-arrow .spinner-border { width: 12px; height: 12px; border-width: 2px; }
    .fh-rd-ask { position: absolute; z-index: 5; right: 0; top: calc(100% + 6px); width: 270px; max-width: 100%; padding: 10px 12px; border-radius: 12px;
      font-size: .8rem; display: grid; gap: 6px; background: var(--bs-body-bg); border: 1px solid #ffb020; box-shadow: 0 0 14px -4px #ffb020, 0 10px 26px -10px rgba(0, 0, 0, .6); }
    .fh-rd-ask-acts { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 6px; margin-top: 2px; }
    .fh-rd-deps { flex: 1; display: flex; gap: 4px; overflow-x: auto; scrollbar-width: thin; }
    .fh-rd-dep { flex: none; border: 1px solid var(--bs-border-color); background: transparent; border-radius: 999px; padding: 1px 9px;
      font-size: .74rem; font-weight: 600; font-variant-numeric: tabular-nums; color: var(--bs-secondary-color); transition: all .15s; }
    .fh-rd-dep.chosen { border-style: dashed; border-color: #c43dff; }
    .fh-rd-dep:hover { color: var(--bs-emphasis-color); }
    .fh-rd-dep.on { color: #fff; border-color: transparent; background: linear-gradient(135deg, #ff6ad5 0%, #c43dff 50%, #6a5cff 100%);
      box-shadow: 0 0 0 2px rgba(196, 61, 255, .18), 0 4px 12px -4px rgba(196, 61, 255, .75); text-shadow: 0 1px 1px rgba(0, 0, 0, .25); }
    .fh-rd-sum { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 10px; font-size: .8rem; margin-bottom: 6px; }
    .fh-rd-sum b { font-variant-numeric: tabular-nums; }
    .fh-rd-of { color: var(--bs-secondary-color); font-size: .72rem; }
    .fh-rd-tag { font-size: .64rem; text-transform: uppercase; letter-spacing: .05em; padding: 0 7px; border-radius: 999px;
      color: #c43dff; border: 1px dashed #c43dff; }
    .fh-rd-legs { list-style: none; margin: 0; padding: 0; }
    .fh-rd-leg { position: relative; padding: 0 0 6px; border-radius: 8px; cursor: zoom-in; transition: background .12s; }
    .fh-rd-leg::before { content: ''; position: absolute; left: 47px; top: 14px; bottom: -4px; border-left: 4px solid var(--c); border-radius: 2px; }
    .fh-rd-leg.walk::before { border-left: 3px dotted var(--c); left: 47.5px; }
    .fh-rd-leg:hover, .fh-rd-leg.hot { background: color-mix(in srgb, var(--c) 14%, transparent); }
    .fh-rd-stop { display: flex; align-items: center; gap: 8px; font-size: .8rem; min-height: 20px; }
    .fh-rd-t { width: 36px; flex: none; text-align: right; font-variant-numeric: tabular-nums; color: var(--bs-secondary-color); font-size: .74rem; }
    .fh-rd-stop i { position: relative; z-index: 1; flex: none; width: 10px; height: 10px; border-radius: 50%; margin-left: 0;
      background: var(--bs-body-bg); border: 2px solid var(--bs-emphasis-color); }
    .fh-rd-name { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; font-weight: 600; }
    .fh-rd-ride { display: flex; flex-wrap: wrap; align-items: center; gap: 3px 6px; margin: 3px 0 0 62px; font-size: .76rem;
      color: var(--bs-secondary-color); }
    .fh-rd-warn { flex-basis: 100%; font-size: .7rem; color: var(--fh-amber, #b7791f); }
    .fh-rd-note { margin-top: 4px; font-size: .72rem; color: var(--bs-secondary-color); }
  `],
})
export class RouteDetail {
  /** The listing's short id: picks are kept per listing and trip. */
  readonly id = input.required<string>();
  /** The trip as shown (its picked departure in place), with its options. */
  readonly trip = input.required<HouseTrip>();
  protected store = inject(HouseTravelStore);
  protected hhmm = hhmm;
  protected drawnNote = drawnNote;
  protected options = computed(() => this.trip().options ?? []);
  protected at = computed(() => this.store.pickOf(this.id(), this.trip()));
  /** On the last departure loaded: › then offers to search for later ones. */
  protected atEnd = computed(() => this.at() >= this.options().length - 1);
  protected lastDepart = computed(() => this.options().at(-1)?.depart ?? this.trip().depart);
  /** Later ones can be asked: a ResRobot route whose departures were kept (an older one gets them all first). */
  protected canExtend = computed(() => {
    const t = this.trip();
    return !t.est && !t.walk_only && !!this.lastDepart() && (!!t.options?.length || t.departures != null);
  });
  protected asking = signal(false);
  protected message = signal('');
  protected loading = computed(() => this.store.extending() === `${this.id()}|${this.trip().point_id}`);

  constructor() {
    // another departure or route: the question and its outcome are over
    effect(() => { this.id(); this.trip().point_id; this.at(); untracked(() => { this.asking.set(false); this.message.set(''); }); });
  }
  protected ask(): void { this.message.set(''); this.asking.set(!this.asking()); }
  protected search(): void {
    const trip = this.trip().point_id;
    this.asking.set(false);
    this.store.loadLater(this.id(), trip, (added, error) => {
      if (added) this.store.focusOn(trip);
      else this.message.set(error ?? 'ResRobot has no later departures for this route.');
    });
  }
  protected hotLeg = computed(() => {
    const l = this.store.shownLeg();
    return l && l.trip === this.trip().point_id ? l.leg : null;
  });
  protected start = computed(() => (this.trip().direction === 'from_point' ? this.trip().label : 'This home'));
  protected end = computed(() => (this.trip().direction === 'from_point' ? 'This home' : this.trip().label));

  protected go(i: number): void {
    const n = this.options().length;
    if (i < 0 || i >= n) return;
    this.store.pick(this.id(), this.trip().point_id, i);
    this.store.focusOn(this.trip().point_id);
  }
  protected hover(i: number): void {
    this.store.hover.set(this.trip().point_id);
    this.store.hoverLeg.set({ trip: this.trip().point_id, leg: i });
  }
  protected colour(g: ProbeLeg): string { return g.mode === 'walk' ? '#9a9aaa' : g.color ?? '#607d8b'; }
  protected ride(g: ProbeLeg): string {
    if (g.mode === 'walk') return `Walk${g.minutes ? ` ${g.minutes} min` : ''}${g.distance_m ? ` · ${Math.round(g.distance_m)} m` : ''}`;
    const m = legMode(g.mode);
    return `${m.label}${g.line ? ` ${g.line}` : ''}${g.direction ? ` towards ${g.direction}` : ''}${g.minutes ? ` · ${g.minutes} min` : ''}`;
  }
  protected depTitle(o: TripOption, i: number): string {
    const parts = [`${hhmm(o.depart)} → ${hhmm(o.arrive)}`, o.minutes != null ? `${Math.round(o.minutes)} min` : '',
      o.transfers != null ? `${o.transfers} change${o.transfers === 1 ? '' : 's'}` : ''].filter(Boolean);
    return parts.join(' · ') + (i === this.trip().chosen ? '\nThe departure the slot asks for (scored)' : '');
  }
}
