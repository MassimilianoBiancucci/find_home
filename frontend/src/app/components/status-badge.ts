import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';

/** A workflow status's colour (tags.yaml statuses): a hue per step, so the board's columns and the list read at a glance. */
export const STATUS_TONE: Record<string, string> = {
  new: '#c43dff', shortlisted: '#19b8e6', contacted: '#2f6bff', viewing: '#14b8a6', on_hold: '#f59f00',
  applied: '#ec4899', bidding: '#f97316', assigned_elsewhere: '#64748b', rejected: '#ff2d55', archived: '#8a8aa0',
};
/** What each status means, for tooltips. */
export const STATUS_HINT: Record<string, string> = {
  new: 'Not looked at yet (glows on the map)', shortlisted: 'Interesting: worth a closer look',
  contacted: 'You wrote to the landlord', viewing: 'A viewing is booked or done',
  on_hold: 'You want it but cannot apply yet (e.g. no BankID)', applied: 'You applied',
  bidding: 'Bidding (buying)', assigned_elsewhere: 'You applied and it went to someone else (not a dislike)',
  rejected: 'Not for you: counts as a dislike for the agent', archived: 'Put away',
};
export const statusTone = (s: string | null | undefined): string => STATUS_TONE[s ?? ''] ?? '#8a8aa0';
export const statusLabel = (s: string | null | undefined): string => (s ?? '').replace(/_/g, ' ');

/** A workflow status as a bright pill in its colour (a dot and the label; `dot` for the dot only). */
@Component({
  selector: 'fh-status-badge',
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `<span class="fh-st-badge" [class.soft]="soft()" [style.--tone]="tone()" [title]="hint()">
    <i class="fh-st-dot" aria-hidden="true"></i>@if (!dot()) { <span>{{ label() }}</span> }</span>`,
  styles: [`
    :host { display: inline-flex; }
    .fh-st-badge { --c1: color-mix(in srgb, var(--tone) 62%, #fff); --c3: color-mix(in srgb, var(--tone) 72%, #000);
      display: inline-flex; align-items: center; gap: 5px; padding: 1px 9px 1px 6px; border-radius: 999px; white-space: nowrap;
      font-size: .74rem; font-weight: 700; line-height: 1.5; color: #fff; text-shadow: 0 1px 1px rgba(0,0,0,.25);
      background: linear-gradient(135deg, var(--c1) 0%, var(--tone) 50%, var(--c3) 100%);
      box-shadow: 0 0 0 2px color-mix(in srgb, var(--tone) 20%, transparent), 0 3px 10px -4px var(--tone); }
    .fh-st-badge.soft { color: var(--tone); background: color-mix(in srgb, var(--tone) 12%, transparent); text-shadow: none;
      box-shadow: inset 0 0 0 1.5px color-mix(in srgb, var(--tone) 70%, transparent); }
    .fh-st-dot { width: 7px; height: 7px; border-radius: 50%; background: #fff; box-shadow: 0 0 5px #fff; }
    .fh-st-badge.soft .fh-st-dot { background: var(--tone); box-shadow: 0 0 5px var(--tone); }
  `],
})
export class StatusBadge {
  readonly status = input<string | null | undefined>('');
  /** Outlined instead of filled (a quieter look, e.g. inside a dense table). */
  readonly soft = input(false);
  readonly dot = input(false);
  protected tone = computed(() => statusTone(this.status()));
  protected label = computed(() => statusLabel(this.status()));
  protected hint = computed(() => `${this.label()}: ${STATUS_HINT[this.status() ?? ''] ?? ''}`);
}
