import { Injectable, computed, inject, signal } from '@angular/core';
import { ChatAlert, ChatControls, ChatFunction, ChatFunctionKey, ChatResources, Conversation, ConversationSummary } from '../../models';
import { ApiService, apiError } from '../../services/api.service';

/** How often the page asks for a running turn's result. */
export const POLL_MS = 1000;
const CONTROLS_KEY = 'fh.chat.controls.';

/** The controls a conversation last used, kept in this browser (a convenience: each turn stores its own). */
export function readControls(conversationId: string): ChatControls {
  try { return JSON.parse(localStorage.getItem(CONTROLS_KEY + conversationId) || '{}') as ChatControls; } catch { return {}; }
}
function saveControls(conversationId: string, c: ChatControls): void {
  try { localStorage.setItem(CONTROLS_KEY + conversationId, JSON.stringify(c)); } catch { /* storage unavailable */ }
}

/**
 * State of the Chat page: the listing, its conversations, the open conversation (turns, alerts, versions), the
 * resources a prompt is made of and the controls of the next turn. A turn runs in the background as an agent run; the
 * store polls the conversation every second until the turn leaves `running`, and stops when the page is left.
 */
@Injectable({ providedIn: 'root' })
export class ChatStore {
  private api = inject(ApiService);
  readonly shortId = signal<string | null>(null);
  readonly functions = signal<ChatFunction[]>([]);
  readonly conversations = signal<ConversationSummary[]>([]);
  readonly conversation = signal<Conversation | null>(null);
  readonly resources = signal<ChatResources | null>(null);
  readonly controls = signal<ChatControls>({});
  readonly error = signal<string | null>(null);
  /** A turn request is on its way (before the conversation says `running`). */
  readonly starting = signal(false);
  readonly running = computed(() => this.conversation()?.running ?? null);
  readonly busy = computed(() => this.starting() || !!this.running());
  readonly latestVersion = computed(() => this.conversation()?.versions.at(-1) ?? null);
  private timer: ReturnType<typeof setTimeout> | null = null;

  loadFunctions(): void {
    if (this.functions().length) return;
    this.api.chatFunctions().subscribe({ next: (r) => this.functions.set(r.items), error: (e) => this.error.set(apiError(e)) });
  }

  /** Load a listing: its resources and conversations; open the newest one. `start`: run "Find what to ask" when the
   *  listing has no conversation yet (the listing page's and Candidates' entry). */
  load(shortId: string, start: 'alerts' | null = null, prefer?: string): void {
    this.stop();
    this.shortId.set(shortId.toUpperCase());
    this.conversation.set(null);
    this.error.set(null);
    this.loadResources();
    this.api.chatConversations(shortId).subscribe({
      next: (r) => {
        this.conversations.set(r.items);
        if (r.items.length) this.open(r.items.find((c) => c.id === prefer)?.id ?? r.items[0].id);
        else if (start === 'alerts') this.run('alerts');
      },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  /** Open a conversation by its id alone (the Runs drawer's link): its listing is loaded with it. */
  openConversation(id: string): void {
    this.api.chatConversation(id).subscribe({ next: (c) => this.load(c.short_id, null, c.id), error: (e) => this.error.set(apiError(e)) });
  }

  loadResources(): void {
    const id = this.shortId();
    if (id) this.api.chatResources(id).subscribe({ next: (r) => this.resources.set(r), error: (e) => this.error.set(apiError(e)) });
  }

  open(conversationId: string): void {
    this.stop();
    this.controls.set(readControls(conversationId));
    this.api.chatConversation(conversationId).subscribe({
      next: (c) => { this.conversation.set(c); if (c.running) this.poll(); },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  /** New chat: a new conversation, with its own Claude session. */
  newChat(then?: (c: Conversation) => void): void {
    const id = this.shortId();
    if (!id) return;
    this.stop();
    this.api.chatNew(id).subscribe({
      next: (c) => {
        this.conversation.set(c);
        this.controls.set(readControls(c.id));
        this.refreshList();
        then?.(c);
      },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  setControls(patch: ChatControls): void {
    const next = { ...this.controls(), ...patch };
    this.controls.set(next);
    const c = this.conversation();
    if (c) saveControls(c.id, next);
  }

  /** Start a turn; a conversation is created first when there is none. */
  run(fn: ChatFunctionKey, text?: string): void {
    if (this.busy()) return;
    const c = this.conversation();
    if (!c) { this.newChat(() => this.run(fn, text)); return; }
    this.starting.set(true);
    this.error.set(null);
    saveControls(c.id, this.controls());
    this.api.chatTurn(c.id, fn, this.controls(), text).subscribe({
      next: () => { this.starting.set(false); this.refresh(); },
      error: (e) => { this.starting.set(false); this.error.set(apiError(e)); this.refresh(); },
    });
  }

  /** Fetch the open conversation; keep polling while a turn runs. */
  refresh(): void {
    const c = this.conversation();
    if (!c) return;
    this.api.chatConversation(c.id).subscribe({
      next: (fresh) => {
        if (this.conversation()?.id !== fresh.id) return;           // the user moved on
        this.conversation.set(fresh);
        if (fresh.running) this.poll();
        else { this.stop(); this.refreshList(); }
      },
      error: (e) => { this.stop(); this.error.set(apiError(e)); },
    });
  }

  private poll(): void {
    if (this.timer) return;
    this.timer = setTimeout(() => { this.timer = null; this.refresh(); }, POLL_MS);
  }

  /** Stop polling (a turn already started keeps running; reopening the conversation picks it up). */
  stop(): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
  }

  refreshList(): void {
    const id = this.shortId();
    if (id) this.api.chatConversations(id).subscribe({ next: (r) => this.conversations.set(r.items) });
  }

  setAlert(a: ChatAlert, patch: { selected?: boolean; question_edit?: string }): void {
    this.patchAlert(a.id, patch);
    this.api.chatAlert(a.id, patch).subscribe({ next: (row) => this.patchAlert(a.id, row), error: (e) => { this.error.set(apiError(e)); this.refresh(); } });
  }
  private patchAlert(id: string, patch: Partial<ChatAlert>): void {
    this.conversation.update((c) => c && { ...c, alerts: c.alerts.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  }

  markSent(version: number): void {
    const c = this.conversation();
    if (c) this.api.chatSent(c.id, version).subscribe({
      next: (fresh) => { this.conversation.set(fresh); this.refreshList(); },
      error: (e) => this.error.set(apiError(e)),
    });
  }

  /** An edited section, for this listing only (an override) until Apply permanently. */
  saveOverride(path: string, body: { value?: unknown; yaml?: string }, done?: (err: string | null) => void): void {
    const id = this.shortId();
    if (id) this.api.chatOverride(id, path, body).subscribe({
      next: (r) => { this.resources.set(r); done?.(null); },
      error: (e) => done?.(apiError(e)),
    });
  }
  resetOverride(path: string): void {
    const id = this.shortId();
    if (id) this.api.chatReset(id, path).subscribe({ next: (r) => this.resources.set(r), error: (e) => this.error.set(apiError(e)) });
  }
  applyOverride(path: string): void {
    const id = this.shortId();
    if (id) this.api.chatApply(id, path).subscribe({ next: (r) => this.resources.set(r), error: (e) => this.error.set(apiError(e)) });
  }
}
