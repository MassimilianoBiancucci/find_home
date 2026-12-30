import { Injectable, inject, signal } from '@angular/core';
import { Observable } from 'rxjs';
import { ApiService, apiError } from '../services/api.service';
import { HouseTravelStore } from './house-travel.store';

/** The target sets of stops: they cannot be excluded or chosen. */
export const STOP_SETS = new Set(['rail', 'bus', 'ferry']);

/**
 * Your corrections of the nearby services, made in the house map's comparison panel: exclude a place
 * (for every home), restore it, or choose one for this home. The server analyses and scores the viewed home before it
 * answers; `changed` then makes the page load its walks and score again.
 */
@Injectable({ providedIn: 'root' })
export class ServicePlacesStore {
  private api = inject(ApiService);
  private travel = inject(HouseTravelStore);
  /** The place being changed (its id, or the set when a choice is cleared). */
  readonly busy = signal<string | null>(null);
  readonly error = signal('');
  readonly note = signal('');
  /** The home last changed; `n` makes a repeat count. */
  readonly changed = signal<{ id: string; n: number } | null>(null);

  exclude(id: string, poi: string, name: string): void {
    this.run(id, poi, null, this.api.excludePlace(poi, id), `${name} is excluded for every home.`);
  }
  restore(id: string, poi: string, name: string): void {
    this.run(id, poi, null, this.api.restorePlace(poi, id), `${name} counts again.`);
  }
  choose(id: string, set: string, poi: string, name: string): void {
    this.run(id, poi, id, this.api.choosePlace(id, set, poi), `This home now walks to ${name}.`);
  }
  clear(id: string, set: string): void {
    this.run(id, set, id, this.api.clearPlace(id, set), 'Back to the nearest place.');
  }
  reset(): void { this.error.set(''); this.note.set(''); }

  /** `routesOf`: the home whose services' routes may change (null: every home). */
  private run(id: string, key: string, routesOf: string | null, call: Observable<{ updating: number }>, done: string): void {
    if (this.busy()) return;
    this.busy.set(key);
    this.reset();
    call.subscribe({
      next: (r) => {
        this.busy.set(null);
        this.note.set(done + (r.updating ? ` ${r.updating} other home${r.updating === 1 ? '' : 's'} near it: scores updating in the background.` : ''));
        this.travel.dropServices(routesOf);
        this.changed.set({ id, n: (this.changed()?.n ?? 0) + 1 });
      },
      error: (e) => { this.busy.set(null); this.error.set(apiError(e)); },
    });
  }
}
