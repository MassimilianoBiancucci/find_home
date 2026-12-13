import { DestroyRef, Injectable, computed, signal } from '@angular/core';
import { ZoneRef } from '../../models';

/** Where the map was right-clicked: coordinates, screen position inside the map, the zone under it (when known), and
 *  the home or the service whose marker was under the mouse (if any). */
export interface MenuContext {
  lat: number; lon: number; x: number; y: number; zone: ZoneRef | null;
  listing?: { short_id: string; area?: string | null } | null;
  /** The service (a place on the map: grocery, gym, …) under the mouse, with its own position. */
  place?: MenuPlace | null;
}
export interface MenuPlace { name: string | null; kind: string | null; lat: number; lon: number; }
export interface MenuEntry {
  id: string;
  label: (ctx: MenuContext) => string;
  run: (ctx: MenuContext) => void;
  enabled?: (ctx: MenuContext) => boolean;
  /** Shown only when this holds (default: always), e.g. only over a home. */
  visible?: (ctx: MenuContext) => boolean;
  order?: number;            // lower first; shell entries use 10, 20, ...
}

/** The map's right-click menu. The shell registers the base entries; modes add theirs while they are active. */
@Injectable({ providedIn: 'root' })
export class ContextMenuService {
  private registered = signal<MenuEntry[]>([]);
  readonly context = signal<MenuContext | null>(null);
  readonly entries = computed(() => [...this.registered()].sort((a, b) => (a.order ?? 50) - (b.order ?? 50)));

  register(destroy: DestroyRef, entries: MenuEntry[]): void {
    this.registered.update((all) => [...all.filter((e) => !entries.some((n) => n.id === e.id)), ...entries]);
    destroy.onDestroy(() => this.registered.update((all) => all.filter((e) => !entries.includes(e))));
  }

  open(ctx: MenuContext): void { this.context.set(ctx); }
  /** Fill in the zone once the lookup answers (the menu opens at once, without waiting). */
  setZone(zone: ZoneRef | null): void { this.context.update((c) => (c ? { ...c, zone } : c)); }
  close(): void { this.context.set(null); }

  run(e: MenuEntry): void {
    const ctx = this.context();
    this.close();
    if (ctx) e.run(ctx);
  }
}
