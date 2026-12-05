import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { InfoButton } from '../../components/info';
import { YamlEditor } from '../../components/yaml-editor';
import { ChatModel, ChatSection } from '../../models';
import { ChatStore } from './chat.store';

const LANG: Record<string, string> = { sv: 'Swedish', en: 'English', mixed: 'Swedish + English', other: 'other' };

/** Right panel, top: the controls of the next turn (start from contact.yaml defaults, kept per conversation). */
@Component({
  selector: 'fh-chat-controls',
  imports: [FormsModule, InfoButton],
  template: `
  @if (store.resources(); as r) {
    @let d = r.defaults; @let c = value();
    <div class="fh-ctl">
      <label for="fh-c-lang">Language</label>
      <select id="fh-c-lang" class="form-select form-select-sm" [ngModel]="c.language" (ngModelChange)="set({ language: $event })">
        <option value="ad">the ad's ({{ lang[r.pack.language] || r.pack.language }})</option>
        @for (l of d.languages ?? []; track l) { <option [value]="l">{{ lang[l] || l }}</option> }
      </select>
    </div>
    <div class="fh-ctl">
      <label for="fh-c-tr">Copy in</label>
      <select id="fh-c-tr" class="form-select form-select-sm" [ngModel]="c.translation ?? ''" (ngModelChange)="set({ translation: $event || null })">
        <option value="">none</option>
        @for (l of d.languages ?? []; track l) { <option [value]="l">{{ lang[l] || l }}</option> }
      </select>
    </div>
    <div class="fh-ctl">
      <span class="fh-ctl-l">Tone</span>
      <div class="fh-chips m-0">
        @for (t of tones(); track t) {
          <button type="button" class="fh-chipf t-violet" [class.sel]="c.tone === t" [title]="d.tones[t]" (click)="set({ tone: t })">
            <span class="fh-chipf-dot"></span>{{ t }}</button>
        }
      </div>
    </div>
    <input class="form-control form-control-sm mb-2" placeholder="tone in your words (optional)" aria-label="Tone in your words"
      [ngModel]="c.tone_text ?? ''" (ngModelChange)="set({ tone_text: $event })" />
    <div class="fh-ctl">
      <span class="fh-ctl-l">Length</span>
      <div class="fh-chips m-0">
        @for (l of lengths(); track l) {
          <button type="button" class="fh-chipf t-contract" [class.sel]="c.length === l" [title]="d.lengths[l][0] + '–' + d.lengths[l][1] + ' words'"
            (click)="set({ length: l })"><span class="fh-chipf-dot"></span>{{ l }}</button>
        }
      </div>
    </div>
    @if (cap()) { <div class="small text-body-secondary mb-2">This site takes at most {{ cap() }} characters.</div> }
    <div class="fh-ctl">
      <label for="fh-c-model">Model <fh-info id="chat.model" /></label>
      <select id="fh-c-model" class="form-select form-select-sm" [ngModel]="store.controls().model ?? ''" (ngModelChange)="set({ model: ($event || undefined) })">
        <option value="">default ({{ d.model.alerts }} / {{ d.model.message }})</option>
        @for (m of models; track m) { <option [value]="m">{{ m }}</option> }
      </select>
    </div>
    <div class="small text-body-secondary">Defaults from <code>config/contact.yaml → defaults</code>; kept for this conversation in this browser.
      <fh-info id="chat.controls" /></div>
  }`,
})
export class ChatControlsPanel {
  protected store = inject(ChatStore);
  protected lang = LANG;
  protected models: ChatModel[] = ['haiku', 'sonnet', 'opus'];
  protected tones = computed(() => Object.keys(this.store.resources()?.defaults.tones ?? {}));
  protected lengths = computed(() => Object.keys(this.store.resources()?.defaults.lengths ?? {}));
  /** The controls shown: the conversation's, over contact.yaml defaults. */
  protected value = computed(() => {
    const d = this.store.resources()?.defaults;
    return { language: d?.language ?? 'ad', translation: d?.translation ?? null, tone: d?.tone, length: d?.length, tone_text: '', ...this.store.controls() };
  });
  protected cap = computed(() => {
    const r = this.store.resources();
    const site = r?.sections.find((s) => s.path.startsWith('sites/'))?.effective as { max_chars?: number } | null;
    return site?.max_chars ?? null;
  });
  protected set(patch: Parameters<ChatStore['setControls']>[0]): void { this.store.setControls(patch); }
}

/** Right panel, bottom: what a prompt is made of. Your sections are editable (an override for this listing, then
 *  Apply permanently or Reset); the listing context is read-only; the templates are listed with their paths. */
@Component({
  selector: 'fh-chat-resources',
  imports: [InfoButton, YamlEditor],
  template: `
  @if (store.resources(); as r) {
    <div class="fh-csec-h">Your details <fh-info id="chat.resources" /><code class="ms-auto">{{ r.contact_file }}</code></div>
    @for (s of r.sections; track s.path) {
      <details class="fh-ccard" [class.over]="s.overridden" [open]="editing() === s.path">
        <summary>{{ s.label }}
          @if (s.path === 'pets' && isList(s.effective)) { <span class="fh-ctopic">{{ $any(s.effective).length }}</span> }
          @if (s.overridden) { <span class="fh-chipf t-ask sel fh-cover" title="Changed for this listing only">override · {{ r.short_id }}</span> }
        </summary>
        @if (editing() === s.path) {
          <fh-yaml-editor [value]="draft" height="220px" (changed)="draft = $event" />
          @if (editError()) { <div class="alert alert-danger py-1 small mt-1" style="white-space:pre-wrap">{{ editError() }}</div> }
          <div class="d-flex gap-2 mt-1">
            <button type="button" class="fh-btn-glow" (click)="save(s)">Save for {{ r.short_id }}</button>
            <button type="button" class="fh-btn-ghost" (click)="editing.set(null)">Cancel</button>
          </div>
        } @else {
          <pre class="fh-cpre small">{{ s.yaml || '(empty)' }}</pre>
          <div class="d-flex flex-wrap gap-2">
            <button type="button" class="fh-btn-ghost" (click)="edit(s)">✎ Edit for this listing</button>
            @if (s.overridden) {
              @if (applying() === s.path) {
                <span class="small">Writes <code>config/contact.yaml</code> for every listing.</span>
                <button type="button" class="fh-btn-glow t-warn" (click)="apply(s)">Yes, apply</button>
                <button type="button" class="fh-btn-ghost" (click)="applying.set(null)">Cancel</button>
              } @else {
                <button type="button" class="fh-btn-ghost" (click)="applying.set(s.path)">Apply permanently</button>
                <button type="button" class="fh-btn-ghost t-bad" (click)="store.resetOverride(s.path)">Reset</button>
              }
            }
          </div>
        }
      </details>
    }

    <div class="fh-csec-h mt-3">Usual questions <fh-info id="chat.questions" /></div>
    @for (q of r.questions; track q.id) {
      <div class="fh-cqrow" [class.skip]="q.keep === false">
        <span class="fh-chipf" [class]="'fh-chipf ' + (q.keep === false ? 't-unknown' : q.keep === true ? 't-yes' : 't-contract')"
          [class.sel]="q.keep !== false">{{ q.keep === false ? 'skip' : q.keep === true ? 'ask' : 'if not in ad' }}</span>
        <span>{{ q.text }}<br /><span class="small text-body-secondary">{{ q.reason }}</span></span>
      </div>
    }

    <div class="fh-csec-h mt-3">Listing context 🔒 <fh-info id="chat.context" /></div>
    <div class="small text-body-secondary mb-1">Read-only: what the model is told about {{ r.short_id }}.
      @if (r.pack.details_checked_at) { Page last read {{ r.pack.details_checked_at.slice(0, 10) }}. }</div>
    @for (part of parts(); track part[0]) {
      <details class="fh-ccard"><summary>{{ part[0] }}</summary><pre class="fh-cpre small">{{ part[1] }}</pre></details>
    }

    <div class="fh-csec-h mt-3">Prompts <fh-info id="chat.prompts" /></div>
    @for (t of r.templates; track t.name) {
      <div class="fh-ctpl"><code>{{ t.name }}</code>
        <button type="button" class="fh-cicon" title="Copy the path" (click)="copy(t.path)">⧉</button></div>
    }
    <div class="small text-body-secondary mt-1">In <code>.agents/skills/find-home/prompts/contact/</code>. <b>Open prompt</b> on a
      message or a turn shows the exact text sent.</div>
  }`,
})
export class ChatResourcesPanel {
  protected store = inject(ChatStore);
  protected editing = signal<string | null>(null);
  protected applying = signal<string | null>(null);
  protected editError = signal<string | null>(null);
  protected draft = '';
  protected parts = computed(() => Object.entries(this.store.resources()?.pack.parts ?? {}));
  protected isList(v: unknown): boolean { return Array.isArray(v); }

  protected edit(s: ChatSection): void {
    this.draft = s.yaml ?? '';
    this.editError.set(null);
    this.editing.set(s.path);
  }
  protected save(s: ChatSection): void {
    this.store.saveOverride(s.path, { yaml: this.draft }, (err) => {
      if (err) this.editError.set(err); else this.editing.set(null);
    });
  }
  protected apply(s: ChatSection): void { this.applying.set(null); this.store.applyOverride(s.path); }
  protected copy(text: string): void { navigator.clipboard?.writeText(text); }
}
