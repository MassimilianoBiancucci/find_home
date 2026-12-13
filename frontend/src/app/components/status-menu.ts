import { ChangeDetectionStrategy, Component, ElementRef, HostListener, afterNextRender, computed, inject, input, output } from '@angular/core';
import { STATUS_HINT, StatusBadge, statusTone } from './status-badge';

/**
 * A menu of the workflow statuses at the pointer (right click on a status badge): each status as its own badge in its
 * colour, the current one filled and marked. A click picks one; Esc, a click outside or another right click closes
 * it; ↑ ↓ move between the statuses. Fixed-positioned and kept inside the window.
 */
@Component({
  selector: 'fh-status-menu',
  imports: [StatusBadge],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  <div class="fh-smenu-back" (click)="closed.emit()" (contextmenu)="$event.preventDefault(); closed.emit()"></div>
  <div class="fh-smenu" role="menu" [attr.aria-label]="'Status of ' + title()" [style.top.px]="pos().top" [style.left.px]="pos().left">
    <div class="fh-smenu-head">Status <span class="fh-smenu-id">{{ title() }}</span></div>
    @for (s of statuses(); track s) {
      <button type="button" role="menuitemradio" class="fh-smenu-item" [class.cur]="s === status()" [attr.aria-checked]="s === status()"
        [style.--tone]="tone(s)" [title]="hint[s] ?? ''" (click)="pick(s)">
        <fh-status-badge [status]="s" [soft]="s !== status()" />
        @if (s === status()) { <span class="fh-smenu-now">current</span> }
      </button>
    }
  </div>`,
  styles: [`
    .fh-smenu-back { position: fixed; inset: 0; z-index: 1080; }
    .fh-smenu { position: fixed; z-index: 1081; width: 220px; padding: 6px; border-radius: 14px;
      background: color-mix(in srgb, var(--bs-body-bg) 88%, transparent); backdrop-filter: blur(10px) saturate(1.4);
      border: 1px solid color-mix(in srgb, var(--fh-violet, #8a5cff) 45%, transparent);
      box-shadow: 0 0 0 3px color-mix(in srgb, var(--fh-violet, #8a5cff) 12%, transparent),
                  0 0 22px -4px color-mix(in srgb, var(--fh-violet, #8a5cff) 55%, transparent), 0 14px 32px -12px rgba(0, 0, 0, .45);
      animation: fh-smenu-in .14s ease-out; transform-origin: top left; }
    @keyframes fh-smenu-in { from { opacity: 0; transform: scale(.94) translateY(-4px); } to { opacity: 1; transform: none; } }
    @media (prefers-reduced-motion: reduce) { .fh-smenu { animation: none; } }
    .fh-smenu-head { display: flex; align-items: center; gap: 6px; padding: 3px 8px 6px; margin-bottom: 4px;
      font-size: .64rem; font-weight: 700; text-transform: uppercase; letter-spacing: .06em; color: var(--bs-secondary-color);
      border-bottom: 1px solid var(--bs-border-color); }
    .fh-smenu-id { margin-left: auto; padding: 0 7px; border-radius: 999px; font-family: var(--bs-font-monospace); font-size: .66rem;
      letter-spacing: 0; text-transform: none; color: #c084fc; box-shadow: 0 0 0 1.5px rgba(192, 132, 252, .45), 0 0 8px rgba(192, 132, 252, .35); }
    .fh-smenu-item { display: flex; align-items: center; gap: 6px; width: 100%; padding: 4px 6px; border: 0; border-radius: 10px;
      background: transparent; text-align: left; cursor: pointer; transition: background .12s, box-shadow .12s; }
    .fh-smenu-item:hover, .fh-smenu-item:focus-visible { outline: none; background: color-mix(in srgb, var(--tone) 13%, transparent);
      box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--tone) 45%, transparent), 0 0 10px -2px color-mix(in srgb, var(--tone) 55%, transparent); }
    .fh-smenu-item.cur { background: color-mix(in srgb, var(--tone) 8%, transparent); }
    .fh-smenu-now { margin-left: auto; font-size: .6rem; font-weight: 700; text-transform: uppercase; letter-spacing: .05em; color: var(--tone); }
  `],
})
export class StatusMenu {
  readonly statuses = input<string[]>([]);
  readonly status = input<string | null>(null);
  /** The listing the menu is for (its id in the header). */
  readonly title = input('');
  readonly x = input(0);
  readonly y = input(0);
  readonly picked = output<string>();
  readonly closed = output<void>();
  protected hint = STATUS_HINT;
  protected tone = statusTone;
  private el = inject(ElementRef<HTMLElement>);
  /** At the pointer, moved back inside the window when it would overflow. */
  protected pos = computed(() => {
    const w = 220, h = 44 + 34 * this.statuses().length;
    const vw = typeof window === 'undefined' ? 1024 : window.innerWidth, vh = typeof window === 'undefined' ? 768 : window.innerHeight;
    return { left: Math.max(8, Math.min(this.x(), vw - w - 8)), top: Math.max(8, Math.min(this.y(), vh - h - 8)) };
  });

  constructor() {
    afterNextRender(() => (this.items()[Math.max(0, this.statuses().indexOf(this.status() ?? ''))] ?? this.items()[0])?.focus());
  }

  protected pick(s: string): void {
    if (s !== this.status()) this.picked.emit(s);
    this.closed.emit();
  }
  private items(): HTMLButtonElement[] {
    return [...(this.el.nativeElement as HTMLElement).querySelectorAll<HTMLButtonElement>('.fh-smenu-item')];
  }
  @HostListener('document:keydown', ['$event'])
  protected onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') { ev.preventDefault(); this.closed.emit(); return; }
    if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
    ev.preventDefault();
    const items = this.items(), i = items.indexOf(document.activeElement as HTMLButtonElement);
    items[(i + (ev.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus();
  }
  @HostListener('window:scroll') @HostListener('window:resize')
  protected onMove(): void { this.closed.emit(); }
}
