import { Component, computed, inject, input, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InfoButton } from '../../components/info';
import { AlertKind, ChatAlert } from '../../models';
import { ChatStore } from './chat.store';

/** Label and bright-badge colour (styles.scss .fh-chipf.t-*) of each alert kind. */
export const ALERT_KIND: Record<AlertKind, { label: string; tone: string }> = {
  contradiction: { label: 'contradiction', tone: 't-ask' },
  red_flag: { label: 'red flag', tone: 't-no' },
  missing: { label: 'missing', tone: 't-contract' },
  ambiguous: { label: 'ambiguous', tone: 't-violet' },
  answered: { label: 'answered', tone: 't-unknown' },
};

/** "5 to ask · 1 red flag · 2 answered": ticked alerts are asked; the others counted by kind. */
export function alertSummary(alerts: ChatAlert[]): string {
  const ask = alerts.filter((a) => a.selected).length;
  const flags = alerts.filter((a) => a.kind === 'red_flag').length;
  const answered = alerts.filter((a) => a.kind === 'answered').length;
  return [`${ask} to ask`, flags ? `${flags} red flag${flags > 1 ? 's' : ''}` : '', answered ? `${answered} answered` : '']
    .filter(Boolean).join(' · ');
}

/** The alerts bubble: one row per alert, ticked ones become questions in the message. */
@Component({
  selector: 'fh-chat-alerts',
  imports: [FormsModule, InfoButton],
  template: `
  <div class="fh-cbubble fh-cbubble-alerts">
    <div class="fh-cbubble-head">
      <b>Alerts</b><fh-info id="chat.alerts" />
      <span class="fh-csum">{{ summary() }}</span>
      <button type="button" class="fh-btn-glow ms-auto" [disabled]="store.busy()" (click)="store.run('questions')"
        title="A short follow-up that asks only the ticked alerts and your usual questions">Questions →</button>
      <button type="button" class="fh-btn-ghost" [disabled]="store.busy()" (click)="store.run('message')"
        title="A first message with your presentation and the ticked alerts">Full message</button>
    </div>
    @for (a of alerts(); track a.id) {
      <div class="fh-calert" [class.off]="!a.selected">
        <button type="button" class="fh-chipf" [class]="'fh-chipf ' + kind[a.kind].tone" [class.sel]="a.selected"
          [attr.aria-pressed]="a.selected" [title]="a.selected ? 'Asked in the message: click to leave it out' : 'Click to ask it'"
          (click)="store.setAlert(a, { selected: !a.selected })"><span class="fh-chipf-dot"></span>{{ kind[a.kind].label }}</button>
        <div class="fh-calert-body">
          <div>{{ a.text }} @if (a.topic) { <span class="fh-ctopic">{{ a.topic }}</span> }</div>
          <div class="fh-cquote" [class.none]="!a.evidence || a.evidence === 'not in the ad'">
            {{ a.evidence && a.evidence !== 'not in the ad' ? '“' + a.evidence + '”' : 'not in the ad' }}</div>
          @if (editing() === a.id) {
            <div class="d-flex gap-1 mt-1">
              <input class="form-control form-control-sm" [(ngModel)]="draft" (keydown.enter)="saveEdit(a)" (keydown.escape)="editing.set(null)"
                aria-label="Your question" />
              <button type="button" class="fh-btn-ghost" (click)="saveEdit(a)">Save</button>
            </div>
          } @else if (a.question || a.question_edit) {
            <div class="fh-cq">? {{ a.question_edit || a.question }}
              @if (a.question_edit) { <span class="fh-ctopic">your wording</span> }
              <button type="button" class="fh-cicon" title="Edit the question" (click)="edit(a)">✎</button></div>
          }
        </div>
      </div>
    } @empty { <div class="small text-body-secondary">No alerts: the model found nothing to ask.</div> }
  </div>`,
})
export class ChatAlerts {
  protected store = inject(ChatStore);
  readonly alerts = input.required<ChatAlert[]>();
  protected kind = ALERT_KIND;
  protected summary = computed(() => alertSummary(this.alerts()));
  protected editing = signal<string | null>(null);
  protected draft = '';

  protected edit(a: ChatAlert): void { this.draft = a.question_edit || a.question || ''; this.editing.set(a.id); }
  protected saveEdit(a: ChatAlert): void {
    this.store.setAlert(a, { question_edit: this.draft.trim(), selected: true });
    this.editing.set(null);
  }
}
