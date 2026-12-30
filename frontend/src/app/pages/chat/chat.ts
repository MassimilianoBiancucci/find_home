import { Component, DestroyRef, TemplateRef, afterNextRender, computed, effect, inject, input, signal, untracked, viewChild } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { InfoButton } from '../../components/info';
import { ChatTurn } from '../../models';
import { LayoutService } from '../../services/layout.service';
import { ChatAlerts } from './chat-alerts';
import { ChatMessage } from './chat-message';
import { ChatControlsPanel, ChatResourcesPanel } from './chat-panel';
import { ChatPromptDialog } from './chat-prompt';
import { ChatConversations, ChatFunctions, ChatListingPicker } from './chat-side';
import { ChatStore, startFunction } from './chat.store';

const FN_LABEL: Record<string, string> = { alerts: 'Find what to ask', intro: 'Simple message', questions: 'Questions',
  message: 'Full message', refine: 'Change the message' };

/** The settings a turn changed against the turn before it, as short chips ("tone: formal"). */
export function changedControls(turn: ChatTurn, before: ChatTurn | undefined): string[] {
  const keys = ['language', 'translation', 'tone', 'length', 'model', 'mention_pets', 'pitch'] as const;
  // a turn from before the pitch existed has none: the same as standard
  const val = (t: ChatTurn, k: typeof keys[number]) => (k === 'pitch' ? !!t.controls.pitch : t.controls[k] ?? null);
  return keys.filter((k) => before && val(turn, k) !== val(before, k))
    .map((k) => k === 'mention_pets' ? `pets: ${turn.controls[k] ? 'mentioned' : 'left out'}`
      : k === 'pitch' ? `simple message: ${turn.controls[k] ? 'best tenant' : 'standard'}` : `${k}: ${turn.controls[k] ?? 'none'}`);
}

/**
 * Chat page (/chat, /chat/:shortId?start=intro|alerts): write to a landlord about one listing. Left box: the listing, the
 * functions, the conversations. Centre: the turns, the alerts and message bubbles, the chat box. Right panel: the
 * controls and what a prompt is made of. A turn is an agent run of kind chat; the store polls until it ends.
 */
@Component({
  selector: 'fh-chat',
  imports: [DatePipe, FormsModule, RouterLink, InfoButton, ChatAlerts, ChatMessage, ChatPromptDialog, ChatListingPicker, ChatFunctions,
    ChatConversations, ChatControlsPanel, ChatResourcesPanel],
  template: `
  <ng-template #listingTpl><fh-chat-listing /></ng-template>
  <ng-template #functionsTpl><fh-chat-functions /></ng-template>
  <ng-template #conversationsTpl><fh-chat-conversations /></ng-template>
  <ng-template #panelTpl><fh-chat-controls /><hr /><fh-chat-resources /></ng-template>

  <div class="fh-page-head">
    <h1>Chat @if (store.shortId(); as id) { · <a class="fh-mono" [routerLink]="['/candidates', id]" title="Open the listing">{{ id }}</a> }</h1>
    @if (store.resources(); as r) { <span class="text-body-secondary small text-truncate" style="max-width: 40ch">{{ r.pack.title }}</span> }
    <fh-info id="chat.page" />
    @if (conv(); as c) {
      <span class="fh-chipf t-violet" title="Total cost of this conversation's turns">{{ '$' + (+c.cost_usd).toFixed(3) }}</span>
      <fh-info id="chat.session" />
    }
    <a class="fh-btn-ghost ms-auto" routerLink="/help/chat">How the chat works</a>
  </div>
  @if (store.error()) { <div class="alert alert-danger py-1 small" style="white-space:pre-wrap">{{ store.error() }}</div> }

  @if (!store.shortId()) {
    <div class="fh-cempty">Pick a listing in the <b>Listing</b> bubble on the left, or open the chat from a listing page
      (<b>Write to landlord</b>) or from Candidates (key <b>w</b>).</div>
  } @else {
    <div class="fh-cthread">
      @if (!conv()?.turns?.length && !store.busy()) {
        <div class="fh-cempty">No turn yet. Start with a <b>Simple message</b> (who you are and that you are interested, no
          questions). <b>Find what to ask</b> lists the questions, for a <b>Questions</b> follow-up once the landlord answers;
          <b>Full message</b> puts everything in one.
          <div class="d-flex gap-2 mt-2 justify-content-center">
            <button type="button" class="fh-btn-glow" (click)="store.run('intro')">Simple message</button>
            <button type="button" class="fh-btn-ghost" (click)="store.run('alerts')">Find what to ask</button>
            <button type="button" class="fh-btn-ghost" (click)="store.run('message')">Full message</button>
          </div></div>
      }
      @if (turns().length) { <div class="fh-csec-h">Turns <fh-info id="chat.thread" /></div> }
      @for (t of turns(); track t.id; let i = $index) {
        <div class="fh-cturn">
          <div class="fh-cturn-head">
            <span class="fh-cwho">you</span><b>{{ fnLabel[t.function] }}</b>
            @for (ch of changed(t, i); track ch) { <span class="fh-ctopic">{{ ch }}</span> }
            @if (t.cache_lost) { <span class="fh-ctopic warn" title="The model changed: this turn read the conversation again at full price">cache lost: model changed</span> }
            <span class="ms-auto small text-body-secondary">{{ t.created_at | date: 'HH:mm' }}
              @if (t.cost_usd != null) { · {{ '$' + (+t.cost_usd).toFixed(4) }} }
              · {{ t.controls.model }}</span>
            <button type="button" class="fh-cicon" title="Open the prompt this turn sent" (click)="promptOf.set(t.id)">⌕</button>
            @if (t.agent_run_id) { <a class="fh-cicon" [routerLink]="'/runs'" [queryParams]="{ agent: t.agent_run_id, kind: 'chat' }" title="This turn's agent run">↗</a> }
          </div>
          @if (t.user_text) { <div class="fh-cyou">{{ t.user_text }}</div> }
          @if (t.status === 'error') {
            <div class="fh-cerr">✕ {{ t.error }}
              @if (raw(t); as rawText) { <details><summary>Raw output</summary><pre class="fh-cpre small">{{ rawText }}</pre></details> }
              @if (i === turns().length - 1) {
                <button type="button" class="fh-btn-ghost mt-1" [disabled]="store.busy()" (click)="retry(t)">Retry</button> }
            </div>
          } @else if (t.status === 'ok' && t.id === lastAlertsTurn()?.id) {
            <fh-chat-alerts [alerts]="conv()!.alerts" />
          } @else if (t.status === 'ok' && t.function === 'alerts') {
            <div class="small text-body-secondary">Alerts replaced by a later run.</div>
          } @else if (t.status === 'ok' && t.id === lastMessageTurn()?.id) {
            <fh-chat-message [versions]="conv()!.versions" [sentVersion]="conv()!.sent_version" [sentAt]="conv()!.sent_at" />
          } @else if (t.status === 'ok') {
            <div class="small text-body-secondary">Version {{ versionOf(t) }} (◂ in the message below).</div>
          } @else if (t.status === 'running') {
            <div class="fh-crun"><span class="fh-chip-dot"></span> writing… {{ elapsed(t) }} s</div>
          }
        </div>
      }
      @if (store.starting()) { <div class="fh-crun"><span class="fh-chip-dot"></span> starting…</div> }
    </div>

    <div class="fh-cbox">
      <textarea class="form-control" rows="2" [(ngModel)]="text" [disabled]="store.busy()"
        [placeholder]="hasVersion() ? 'Type a change: shorter, more formal, don\\'t ask about parking… (Enter sends, Shift+Enter: new line)' : 'Anything the message should say or avoid (Enter writes the simple message)'"
        aria-label="Your message to the chat" (keydown.enter)="send($event)"></textarea>
      <button type="button" class="fh-btn-glow" [disabled]="store.busy() || (hasVersion() && !text.trim())" (click)="send()">
        {{ hasVersion() ? 'Send' : 'Simple message' }}</button>
    </div>
  }
  @if (promptOf(); as id) { <fh-chat-prompt [turnId]="id" (closed)="promptOf.set(null)" /> }`,
})
export class ChatPage {
  protected store = inject(ChatStore);
  private layout = inject(LayoutService);
  /** Route param and query (withComponentInputBinding). */
  readonly shortId = input<string | undefined>(undefined);
  readonly start = input<string | undefined>(undefined);
  /** ?conversation=<id>: open that conversation (the Runs drawer's link). */
  readonly conversation = input<string | undefined>(undefined);
  protected fnLabel = FN_LABEL;
  protected text = '';
  protected promptOf = signal<string | null>(null);
  protected now = signal(Date.now());
  protected conv = this.store.conversation;
  protected turns = computed(() => this.conv()?.turns ?? []);
  protected hasVersion = computed(() => !!this.conv()?.versions.length);
  protected lastAlertsTurn = computed(() => [...this.turns()].reverse().find((t) => t.function === 'alerts' && t.status === 'ok'));
  protected lastMessageTurn = computed(() => [...this.turns()].reverse().find((t) => t.function !== 'alerts' && t.status === 'ok'));
  private listingTpl = viewChild.required<TemplateRef<unknown>>('listingTpl');
  private functionsTpl = viewChild.required<TemplateRef<unknown>>('functionsTpl');
  private conversationsTpl = viewChild.required<TemplateRef<unknown>>('conversationsTpl');
  private panelTpl = viewChild.required<TemplateRef<unknown>>('panelTpl');

  constructor() {
    const destroy = inject(DestroyRef);
    this.store.loadFunctions();
    afterNextRender(() => this.layout.register(destroy, [
      { id: 'chat-listing', title: 'Listing', tpl: this.listingTpl() },
      { id: 'chat-functions', title: 'Functions', tpl: this.functionsTpl() },
      { id: 'chat-conversations', title: 'Conversations', tpl: this.conversationsTpl() },
    ], { title: 'Chat', tpl: this.panelTpl(), info: 'chat.panel' }));
    effect(() => {
      const id = this.shortId(), start = this.start(), conv = this.conversation();
      untracked(() => {
        if (conv && conv !== this.store.conversation()?.id) {
          if (id) this.store.load(id, null, conv); else this.store.openConversation(conv);
        } else if (id && id.toUpperCase() !== this.store.shortId()) this.store.load(id, startFunction(start));
        else if (!id && !conv) { this.store.stop(); this.store.shortId.set(null); this.store.conversation.set(null); this.store.resources.set(null); }
      });
    });
    const tick = setInterval(() => { if (this.store.running()) this.now.set(Date.now()); }, 1000);
    destroy.onDestroy(() => { clearInterval(tick); this.store.stop(); });
  }

  protected changed(t: ChatTurn, i: number): string[] { return changedControls(t, this.turns()[i - 1]); }
  protected elapsed(t: ChatTurn): number { return Math.max(0, Math.round((this.now() - new Date(t.created_at).getTime()) / 1000)); }
  protected raw(t: ChatTurn): string | null {
    const o = (t.output ?? {}) as { raw?: string | null; structured_output?: unknown };
    return o.raw || (o.structured_output ? JSON.stringify(o.structured_output, null, 2) : null);
  }
  protected versionOf(t: ChatTurn): number | string { return this.conv()?.versions.find((v) => v.turn_id === t.id)?.version ?? '?'; }
  protected retry(t: ChatTurn): void { this.store.run(t.function, t.user_text ?? undefined); }

  /** Enter sends (a change once a version exists, else the simple first message); Shift+Enter adds a line. */
  protected send(ev?: Event): void {
    if (ev && (ev as KeyboardEvent).shiftKey) return;
    ev?.preventDefault();
    if (this.store.busy()) return;
    const text = this.text.trim();
    if (this.hasVersion()) { if (!text) return; this.store.run('refine', text); }
    else this.store.run('intro', text || undefined);
    this.text = '';
  }
}
