import { Component, HostListener, inject, input, output, signal } from '@angular/core';
import { TurnPrompt } from '../../models';
import { ApiService, apiError } from '../../services/api.service';

/** Open prompt: the exact text a turn sent to Claude, and the system prompt file every turn uses. */
@Component({
  selector: 'fh-chat-prompt',
  template: `
  <div class="fh-explain-backdrop" (click)="closed.emit()">
    <div class="fh-explain-dialog fh-cprompt" role="dialog" aria-modal="true" aria-label="Prompt" (click)="$event.stopPropagation()">
      <div class="d-flex align-items-center gap-2 mb-2">
        <h2 class="h6 m-0">Prompt of this turn</h2>
        @if (p(); as x) { <span class="fh-ctopic">{{ x.function }} · {{ x.full_prompt ? 'FULL: listing and your details included' : 'DELTA: the session already has the listing and your details' }}</span> }
        <button type="button" class="btn-close ms-auto" aria-label="Close" (click)="closed.emit()"></button>
      </div>
      @if (error()) { <div class="alert alert-danger py-1 small">{{ error() }}</div> }
      @if (p(); as x) {
        <div class="d-flex gap-2 mb-1">
          <button type="button" class="fh-btn-ghost" [class.sel]="tab() === 'prompt'" (click)="tab.set('prompt')">Prompt</button>
          <button type="button" class="fh-btn-ghost" [class.sel]="tab() === 'system'" (click)="tab.set('system')">System prompt</button>
          <button type="button" class="fh-btn-glow ms-auto" (click)="copy(tab() === 'prompt' ? x.prompt : x.system_prompt)">{{ copied() ? 'Copied ✓' : 'Copy' }}</button>
        </div>
        @if (tab() === 'system') { <div class="small text-body-secondary mb-1">File: <code>{{ x.system_prompt_file }}</code> (the same on every turn)</div> }
        <pre class="fh-cpre">{{ tab() === 'prompt' ? x.prompt : x.system_prompt }}</pre>
        <div class="small text-body-secondary">Stored in <code>chat_turns.prompt</code>@if (x.agent_run_id) { and <code>runs/…/prompt.md</code> of run
          <code>{{ x.agent_run_id.slice(0, 8) }}</code> }.</div>
      } @else if (!error()) { <div class="small text-body-secondary">Loading…</div> }
    </div>
  </div>`,
})
export class ChatPromptDialog {
  private api = inject(ApiService);
  readonly turnId = input.required<string>();
  readonly closed = output<void>();
  protected p = signal<TurnPrompt | null>(null);
  protected error = signal<string | null>(null);
  protected tab = signal<'prompt' | 'system'>('prompt');
  protected copied = signal(false);

  ngOnInit(): void {
    this.api.chatPrompt(this.turnId()).subscribe({ next: (x) => this.p.set(x), error: (e) => this.error.set(apiError(e)) });
  }
  protected copy(text: string): void {
    navigator.clipboard?.writeText(text).then(() => { this.copied.set(true); setTimeout(() => this.copied.set(false), 1500); });
  }
  @HostListener('document:keydown.escape')
  onEsc(): void { this.closed.emit(); }
}
