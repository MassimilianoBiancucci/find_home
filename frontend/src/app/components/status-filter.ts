import { ChangeDetectionStrategy, Component, ElementRef, HostListener, computed, inject, input, model, signal } from '@angular/core';
import { StatusBadge, statusTone } from './status-badge';

/**
 * Which workflow statuses to show: a dropdown of checkboxes, one per status with its coloured badge and how many
 * homes have it, plus All / Active (every status but the terminal ones) / Only one. An empty choice means all.
 */
@Component({
  selector: 'fh-status-filter',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [StatusBadge],
  template: `
  <button type="button" class="fh-sf-btn" [class.on]="selected().length" (click)="open.set(!open())" [attr.aria-expanded]="open()"
    aria-haspopup="true" title="Which statuses to show">
    @if (!selected().length) { <span>All statuses</span> }
    @else {
      @for (s of selected().slice(0, 3); track s) { <i class="fh-sf-dot" [style.background]="tone(s)"></i> }
      <span>{{ summary() }}</span>
    }
    <span class="fh-sf-caret" aria-hidden="true">▾</span>
  </button>
  @if (open()) {
    <div class="fh-sf-panel" role="menu">
      <div class="fh-sf-quick">
        <button type="button" (click)="selected.set([])">All</button>
        <button type="button" (click)="selected.set(active())" title="Every status but rejected, archived and assigned elsewhere">Active</button>
      </div>
      @for (s of statuses(); track s) {
        <label class="fh-sf-row" [class.term]="terminal().includes(s)">
          <input type="checkbox" class="form-check-input" [checked]="isOn(s)" (change)="toggle(s)" />
          <fh-status-badge [status]="s" [soft]="!isOn(s)" />
          <span class="fh-sf-n">{{ counts()[s] ?? 0 }}</span>
          <button type="button" class="fh-sf-only" (click)="$event.preventDefault(); selected.set([s])" [title]="'Only ' + s.replace('_', ' ')">only</button>
        </label>
      }
    </div>
  }`,
  styles: [`
    :host { position: relative; display: inline-block; }
    .fh-sf-btn { display: inline-flex; align-items: center; gap: 6px; height: 31px; padding: 0 10px; border-radius: 8px; font-size: .84rem;
      border: 1px solid var(--bs-border-color); background: var(--bs-body-bg); color: var(--bs-body-color); }
    .fh-sf-btn.on { border-color: var(--fh-violet); box-shadow: 0 0 0 3px var(--fh-violet-soft); }
    .fh-sf-dot { width: 9px; height: 9px; border-radius: 50%; margin-right: -2px; box-shadow: 0 0 0 1.5px var(--bs-body-bg); }
    .fh-sf-caret { font-size: .7rem; color: var(--bs-secondary-color); }
    .fh-sf-panel { position: absolute; z-index: 1050; top: calc(100% + 6px); left: 0; min-width: 270px; padding: 8px; border-radius: 12px;
      background: var(--bs-body-bg); border: 1px solid color-mix(in srgb, var(--fh-violet) 40%, transparent);
      box-shadow: 0 0 0 3px var(--fh-violet-soft), 0 12px 30px -8px rgba(0,0,0,.5); }
    .fh-sf-quick { display: flex; gap: 6px; padding: 0 2px 8px; margin-bottom: 4px; border-bottom: 1px dashed var(--bs-border-color); }
    .fh-sf-quick button { border: 1px solid var(--bs-border-color); background: transparent; border-radius: 999px; padding: 1px 11px;
      font-size: .76rem; font-weight: 600; color: var(--bs-body-color); }
    .fh-sf-quick button:hover { border-color: var(--fh-violet); color: var(--fh-violet); }
    .fh-sf-row { display: flex; align-items: center; gap: 8px; padding: 4px 6px; border-radius: 8px; cursor: pointer; }
    .fh-sf-row:hover { background: var(--fh-hover); }
    .fh-sf-row.term { opacity: .85; }
    .fh-sf-row input { margin: 0; }
    .fh-sf-n { margin-left: auto; font-size: .76rem; color: var(--bs-secondary-color); font-variant-numeric: tabular-nums; }
    .fh-sf-only { border: 0; background: none; font-size: .7rem; color: var(--fh-violet); padding: 0 2px; visibility: hidden; }
    .fh-sf-row:hover .fh-sf-only { visibility: visible; }
  `],
})
export class StatusFilter {
  /** Every status, in workflow order (tags.yaml). */
  readonly statuses = input<string[]>([]);
  /** The end statuses (tags.yaml terminal_statuses): left out of "Active". */
  readonly terminal = input<string[]>([]);
  /** How many homes have each status. */
  readonly counts = input<Record<string, number>>({});
  /** The chosen statuses; empty means all. */
  readonly selected = model<string[]>([]);
  protected open = signal(false);
  private el = inject(ElementRef<HTMLElement>);
  protected tone = statusTone;
  protected active = computed(() => this.statuses().filter((s) => !this.terminal().includes(s)));
  protected summary = computed(() => {
    const sel = this.selected();
    if (sel.length === this.active().length && sel.every((s) => this.active().includes(s))) return 'Active';
    return sel.length === 1 ? sel[0].replace(/_/g, ' ') : `${sel.length} statuses`;
  });
  protected isOn(s: string): boolean { return !this.selected().length || this.selected().includes(s); }
  protected toggle(s: string): void {
    const cur = this.selected().length ? this.selected() : this.statuses();
    const next = cur.includes(s) ? cur.filter((x) => x !== s) : [...cur, s];
    if (!next.length) return;                       // at least one status stays on (none would read as "all")
    // every status on is "all"; keep the workflow order
    this.selected.set(next.length === this.statuses().length ? [] : this.statuses().filter((x) => next.includes(x)));
  }
  @HostListener('document:click', ['$event'])
  protected outside(ev: MouseEvent): void {
    if (this.open() && !(this.el.nativeElement as HTMLElement).contains(ev.target as Node)) this.open.set(false);
  }
  @HostListener('document:keydown.escape')
  protected esc(): void { this.open.set(false); }
}
