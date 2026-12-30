import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { DatePipe } from '@angular/common';
import { InfoButton } from '../../components/info';
import { MessageKind, MessageVersion } from '../../models';
import { SitesStore } from '../../services/sites.store';
import { ChatPromptDialog } from './chat-prompt';
import { ChatStore } from './chat.store';
import { placeholderParts, wordDiff } from './word-diff';

/** Label and bright-badge colour of each kind of message. */
export const MESSAGE_KIND: Record<MessageKind, { label: string; tone: string; title: string }> = {
  intro: { label: 'simple', tone: 't-yes', title: 'Simple message: who you are and that you are interested, no questions' },
  questions: { label: 'questions', tone: 't-contract', title: 'Questions: a follow-up that asks only the questions' },
  message: { label: 'full', tone: 't-violet', title: 'Full message: your presentation and your questions' },
};

/** The message bubble: one version at a time (◂ ▸), the words it changed, [placeholders] as pills, the copy in
 *  another language, and Copy / Open on the site (each ad of the listing, open ones first, in a new tab) / Mark as
 *  sent / Open prompt. */
@Component({
  selector: 'fh-chat-message',
  imports: [DatePipe, InfoButton, ChatPromptDialog],
  template: `
  @let v = version();
  @if (v) {
    <div class="fh-cbubble fh-cbubble-msg">
      <div class="fh-cbubble-head">
        <b>Message v{{ v.version }}</b>
        @if (kinds[v.kind]; as k) { <span [class]="'fh-chipf sel ' + k.tone" [title]="k.title"><span class="fh-chipf-dot"></span>{{ k.label }}</span> }
        <fh-info id="chat.message" />
        <span class="fh-cver">
          <button type="button" class="fh-cicon" [disabled]="idx() === 0" title="Older version" aria-label="Older version" (click)="step(-1)">◂</button>
          {{ idx() + 1 }} / {{ versions().length }}
          <button type="button" class="fh-cicon" [disabled]="idx() === versions().length - 1" title="Newer version" aria-label="Newer version" (click)="step(1)">▸</button>
        </span>
        @if (idx() > 0) {
          <button type="button" class="fh-chipf t-violet" [class.sel]="showDiff()" (click)="showDiff.set(!showDiff())"
            title="Show what this version changed against the one before"><span class="fh-chipf-dot"></span>changes</button>
        }
        @if (sentVersion() === v.version) { <span class="fh-chipf t-yes sel" title="You marked this version as sent">sent ✓ {{ sentAt() | date: 'd MMM HH:mm' }}</span> }
      </div>
      <div class="fh-cbody">
        @if (showDiff() && diff(); as parts) {
          @for (p of parts; track $index) { <span [class]="'fh-d-' + p.kind">{{ p.text }}</span> }
        } @else {
          @for (p of bodyParts(); track $index) { @if (p.ph) { <span class="fh-cph" title="A fact the model did not have: fill it in">{{ p.text }}</span> } @else { {{ p.text }} } }
        }
      </div>
      @if (v.translation) {
        <div class="fh-ctrans"><span class="fh-ctopic">{{ v.translation_language || 'copy' }}</span>
          <div class="fh-cbody">{{ v.translation }}</div></div>
      }
      @if (v.placeholders.length) {
        <div class="small mt-1">To fill: @for (p of v.placeholders; track p) { <span class="fh-cph">{{ p }}</span> }
          <span class="text-body-secondary">· add the facts to your details (right panel) so the next version has them</span></div>
      }
      @if (v.note) { <div class="fh-cnote">ⓘ {{ v.note }}</div> }
      <div class="d-flex flex-wrap gap-2 mt-2 align-items-center">
        <button type="button" class="fh-btn-glow" (click)="copy(v)">{{ copied() ? 'Copied ✓' : (v.translation ? 'Copy message' : 'Copy') }}</button>
        @if (v.translation) { <button type="button" class="fh-btn-ghost" (click)="copy(v, true)">Copy with the translation</button> }
        @for (a of ads(); track a.url) {
          <a class="fh-btn-ghost fh-copen" [href]="a.url" target="_blank" rel="noopener noreferrer"
            [title]="a.open ? 'Open the ad to send the message there' : 'This ad looks ' + (a.status ?? 'unchecked') + ': open it to check'">Open on {{ a.name }} ↗</a>
        }
                @if (confirming()) {
          <span class="small">You sent v{{ v.version }} yourself? The listing becomes <b>contacted</b>.</span>
          <button type="button" class="fh-btn-glow t-warn" (click)="markSent(v)">Yes, mark as sent</button>
          <button type="button" class="fh-btn-ghost" (click)="confirming.set(false)">Cancel</button>
        } @else {
          <button type="button" class="fh-btn-ghost" (click)="confirming.set(true)" title="The app never sends: copy, send it on the site, then mark it">Mark as sent</button>
        }
        <button type="button" class="fh-btn-ghost" (click)="promptOf.set(v.turn_id)" title="The exact text this version's turn sent to Claude">Open prompt</button>
        <span class="small text-body-secondary ms-auto">{{ v.body.split(' ').length }} words · {{ v.body.length }} characters · {{ v.language }}</span>
      </div>
      @if (v.asked.length) {
        <details class="small mt-1"><summary>Questions in this version ({{ v.asked.length }})</summary>
          <ul class="mb-0">@for (q of v.asked; track $index) { <li>{{ q }}</li> }</ul></details>
      }
    </div>
  }
  @if (promptOf(); as t) { <fh-chat-prompt [turnId]="t" (closed)="promptOf.set(null)" /> }`,
})
export class ChatMessage {
  protected store = inject(ChatStore);
  readonly versions = input.required<MessageVersion[]>();
  readonly sentVersion = input<number | null>(null);
  readonly sentAt = input<string | null>(null);
  protected kinds = MESSAGE_KIND;
  protected idx = signal(0);
  protected showDiff = signal(false);
  protected confirming = signal(false);
  protected copied = signal(false);
  private sites = inject(SitesStore);
  /** The listing's ads to send the message on: open ones first, each with its site's name. */
  protected ads = computed(() => (this.store.resources()?.pack.ad_status ?? [])
    .filter((a): a is typeof a & { url: string } => !!a.url)
    .map((a) => ({ url: a.url, status: a.status, open: a.status === 'open' || a.status == null || a.status === 'unknown',
                   name: this.sites.name(a.site) }))
    .sort((a, b) => Number(b.open) - Number(a.open)));
  protected promptOf = signal<string | null>(null);
  protected version = computed(() => this.versions()[this.idx()] ?? null);
  protected bodyParts = computed(() => placeholderParts(this.version()?.body ?? ''));
  protected diff = computed(() => {
    const i = this.idx(), vs = this.versions();
    return i > 0 ? wordDiff(vs[i - 1].body, vs[i].body) : null;
  });

  constructor() {
    this.sites.load();
    // a new version arrives: show it
    effect(() => { const n = this.versions().length; untracked(() => this.idx.set(Math.max(0, n - 1))); });
  }
  protected step(d: number): void { this.idx.update((i) => Math.min(this.versions().length - 1, Math.max(0, i + d))); }
  protected copy(v: MessageVersion, withTranslation = false): void {
    const text = withTranslation && v.translation ? `${v.body}\n\n---\n\n${v.translation}` : v.body;
    navigator.clipboard?.writeText(text).then(() => { this.copied.set(true); setTimeout(() => this.copied.set(false), 1500); });
  }
  protected markSent(v: MessageVersion): void { this.confirming.set(false); this.store.markSent(v.version); }
}
