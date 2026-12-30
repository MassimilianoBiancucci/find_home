import { Component, ElementRef, computed, effect, inject, input, model, output, signal, untracked } from '@angular/core';
import { openInGoogleMaps } from '../components/google-maps';
import { GoogleMapsIcon } from '../components/google-maps-icon';
import { InfoButton } from '../components/info';
import { toneColor, walkTone } from '../format';
import { ExcludedPlace, HouseLocation } from '../models';
import { ApiService } from '../services/api.service';
import { setColour } from '../set-colours';
import { STOP_SETS, ServicePlacesStore } from './service-places.store';

/**
 * The comparison panel under the house map, opened by a click on a service there or by its button: the places of one service set within reach of the home, nearest first,
 * with their actions (use this one, exclude, Google Maps), the excluded ones with Restore, and for the gyms the closest SATS and the
 * closest other gym.
 */
@Component({
  selector: 'fh-service-compare',
  imports: [InfoButton, GoogleMapsIcon],
  template: `
  @let l = loc();
  <div class="fh-sc">
    <div class="fh-sc-tabs" role="tablist" aria-label="Service">
      @for (s of sets(); track s) {
        <button type="button" role="tab" class="fh-pbadge" [class.on]="s === set()" [attr.aria-selected]="s === set()" [style.--b]="dot(s)" (click)="set.set(s)">
          {{ l.set_labels[s] ?? s }} <small>{{ l.walks[s].nearby?.length ?? 0 }}</small></button>
      }
      <fh-info id="house.places" />
      <button type="button" class="fh-pbadge ms-auto" (click)="closed.emit()">Close</button>
    </div>
    @let w = l.walks[set()!];
    @if (w) {
      @if (w.by_category?.length) {
        <div class="fh-sc-closest">
          @for (c of w.by_category; track c.category) {
            <span>Closest {{ c.label }}: @if (c.place; as p) { <b>{{ p.name }}</b> · <b [style.color]="tone(p.minutes)">{{ p.minutes }} min</b> } @else { none within {{ l.cutoff_min }} min }</span>
          }
        </div>
      }
      <div class="fh-sc-list">
        @for (p of w.nearby ?? []; track p.id) {
          <div class="fh-sc-row" [class.used]="p.id === w.target_id" [class.marked]="p.id === marked()">
            <button type="button" class="fh-sc-name" (click)="picked.emit({ set: set()!, id: p.id! })" title="Show it on the map">{{ p.name }}
              @if (p.id === w.target_id) { <i>{{ w.chosen ? '★ your choice' : 'nearest' }}</i> }</button>
            <span class="fh-sc-hours" [title]="p.hours ?? ''">{{ p.hours ?? '' }}</span>
            <b [style.color]="tone(p.minutes)" [title]="p.minutes <= l.choice_within_min ? 'Within ' + l.choice_within_min + ' min: counts for the choice' : ''">{{ p.minutes }} min{{ p.minutes <= l.choice_within_min ? ' •' : '' }}</b>
            <span class="fh-sc-acts">
              @if (p.id !== w.target_id) {
                <button type="button" class="fh-pbadge good" [disabled]="!!store.busy()" (click)="store.choose(id(), set()!, p.id!, p.name)" title="For this home only">Use this one</button>
              } @else if (w.chosen) {
                <button type="button" class="fh-pbadge" [disabled]="!!store.busy()" (click)="store.clear(id(), set()!)">Back to nearest</button>
              }
              <button type="button" class="fh-pbadge bad" [disabled]="!!store.busy()" (click)="store.exclude(id(), p.id!, p.name)" title="For every home; you can restore it">Exclude</button>
              <button type="button" class="fh-pbadge fh-sc-gm" title="Open in Google Maps: photos, reviews and opening hours, in a new tab" (click)="maps(p.lat, p.lon, p.name)" [attr.aria-label]="'Open ' + p.name + ' in Google Maps'"><fh-google-maps-icon /></button>
            </span>
          </div>
        } @empty { <div class="small text-body-secondary">Nothing within {{ l.cutoff_min }} min.</div> }
      </div>
      @if (w.excluded?.length) {
        <div class="fh-tgroup">Excluded, within reach of this home</div>
        @for (p of w.excluded; track p.id) {
          <div class="fh-sc-row off"><span class="fh-sc-name">{{ p.name }}</span><span class="fh-sc-hours"></span><b>{{ p.minutes }} min</b>
            <span class="fh-sc-acts"><button type="button" class="fh-pbadge" [disabled]="!!store.busy()" (click)="store.restore(id(), p.id!, p.name)">Restore</button></span></div>
        }
      }
    }
    @if (excluded().length) {
      <button type="button" class="fh-sc-all" [attr.aria-expanded]="showAll()" (click)="showAll.set(!showAll())">{{ showAll() ? 'Hide' : 'Show' }} every excluded place ({{ excluded().length }})</button>
      @if (showAll()) {
        @for (p of excluded(); track p.poi_id) {
          <div class="fh-sc-row off"><span class="fh-sc-name">{{ p.name ?? p.category }}</span>
            <span class="fh-sc-hours">{{ p.in_data ? '' : 'no longer in the data' }}</span><span></span>
            <span class="fh-sc-acts"><button type="button" class="fh-pbadge" [disabled]="!!store.busy()" (click)="store.restore(id(), p.poi_id, p.name ?? p.category)">Restore</button>
              <button type="button" class="fh-pbadge fh-sc-gm" title="Open in Google Maps: photos, reviews and opening hours, in a new tab" (click)="maps(p.lat, p.lon, p.name)" [attr.aria-label]="'Open ' + (p.name ?? p.category) + ' in Google Maps'"><fh-google-maps-icon /></button></span></div>
        }
      }
    }
    @if (store.busy()) { <div class="small text-body-secondary mt-1">Updating the walks and the score…</div> }
    @if (store.error()) { <div class="small text-danger mt-1">{{ store.error() }}</div> }
  </div>`,
  styles: [`
    .fh-sc { margin-top: 8px; padding: 8px; border-radius: 10px; border: 1px solid var(--bs-border-color); }
    .fh-sc-tabs { display: flex; flex-wrap: wrap; gap: 6px; align-items: center; margin-bottom: 6px; }
    .fh-sc-closest { display: flex; flex-wrap: wrap; gap: 4px 16px; font-size: .8rem; margin-bottom: 6px; }
    .fh-sc-list { max-height: 300px; overflow-y: auto; }
    .fh-sc-row { display: grid; grid-template-columns: minmax(0, 1.4fr) minmax(0, .9fr) 72px 202px; gap: 8px; align-items: center; padding: 3px 4px; font-size: .8rem;
      border-radius: 6px; }
    .fh-sc-row.used { background: var(--fh-violet-soft); }
    .fh-sc-row.marked { box-shadow: inset 0 0 0 1.5px var(--fh-violet), 0 0 12px -3px var(--fh-violet); }
    .fh-sc-row.off .fh-sc-name { text-decoration: line-through; opacity: .7; }
    .fh-sc-row b { text-align: right; white-space: nowrap; font-variant-numeric: tabular-nums; }
    .fh-sc-name { border: 0; background: transparent; color: inherit; padding: 0; text-align: left; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fh-sc-name i { font-style: normal; font-size: .7rem; color: var(--fh-violet); }
    .fh-sc-hours { font-size: .72rem; color: var(--bs-secondary-color); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
    .fh-sc-acts { display: flex; gap: 4px; justify-content: flex-end; }
    .fh-sc-gm { --b: #4285f4; display: inline-flex; align-items: center; justify-content: center; padding: 1px 8px; background: #fff; }
    .fh-sc-gm:hover { background: #e8f0fe; }
    .fh-sc-all { border: 0; background: transparent; color: var(--fh-violet); font-size: .76rem; padding: 4px 0; }
  `],
})
export class ServiceCompare {
  readonly loc = input.required<HouseLocation>();
  /** The service set listed. */
  readonly set = model<string | null>(null);
  /** The place clicked on the map: its row is marked and scrolled to. */
  readonly marked = input<string | null>(null);
  readonly closed = output<void>();
  /** A row's name clicked: show the place on the map. */
  readonly picked = output<{ set: string; id: string }>();
  protected store = inject(ServicePlacesStore);
  private api = inject(ApiService);
  private el = inject<ElementRef<HTMLElement>>(ElementRef);
  protected id = computed(() => this.loc().listing.short_id);
  protected sets = computed(() => (this.loc().sets ?? Object.keys(this.loc().walks)).filter((s) => !STOP_SETS.has(s) && this.loc().walks[s]));
  protected excluded = signal<ExcludedPlace[]>([]);
  protected showAll = signal(false);
  protected dot = setColour;
  protected maps = openInGoogleMaps;
  protected tone(m: number): string { return toneColor(walkTone(m, this.loc().walk_colours)); }

  constructor() {
    effect(() => {
      if (this.marked() && this.set()) setTimeout(() => this.el.nativeElement.querySelector('.fh-sc-row.marked')?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' }));
    });
    effect(() => {
      this.store.changed();
      untracked(() => this.api.excludedPlaces().subscribe({ next: (r) => this.excluded.set(r.items), error: () => undefined }));
    });
  }
}
