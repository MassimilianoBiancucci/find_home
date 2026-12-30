import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HELP } from '../../help';
import { ChatResources, Conversation, MessageVersion } from '../../models';
import { ApiService } from '../../services/api.service';
import { ChatMessage } from './chat-message';
import { ChatControlsPanel, ChatResourcesPanel, petAware } from './chat-panel';
import { POLL_MS, ChatStore } from './chat.store';
import { ChatAlerts, alertSummary } from './chat-alerts';
import { ChatFunctions } from './chat-side';
import { changedControls } from './chat';

const conv = (running: boolean, extra: Partial<Conversation> = {}): Conversation => ({
  id: 'c1', listing_id: 'l1', short_id: 'L-TEST', session_id: 's1', model: 'sonnet', sent_at: null, sent_version: null, cost_usd: 0,
  created_at: '', updated_at: '', turns: [], alerts: [], versions: [],
  running: running ? ({ id: 't1', status: 'running' } as Conversation['running']) : null, ...extra,
});
const resources = { short_id: 'L-TEST', listing_id: 'l1', contact_file: 'config/contact.yaml', questions: [], templates: [],
  defaults: { tone: 'friendly', tones: { friendly: 'Warm.' }, length: 'medium', lengths: { medium: [100, 170] }, model: { alerts: 'sonnet', message: 'sonnet' } },
  pack: { language: 'sv', origin_site: 'qasa', details_checked_at: null, rendered: '', parts: {}, settled: [], title: '', facts: {} },
  sections: [
    { path: 'pets', label: 'Pets', value: [{ name: 'Misse' }], yaml: '- name: Misse' },
    { path: 'me', label: 'About me', value: {}, yaml: 'first_name: Alex' },
  ] } as unknown as ChatResources;

function setup(api: Record<string, unknown>) {
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ApiService, useValue: api }] });
  return TestBed.inject(ChatStore);
}

describe('ChatStore', () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => { vi.useRealTimers(); TestBed.resetTestingModule(); try { localStorage.clear(); } catch { /* none */ } });

  it('polls while a turn runs and stops once it is ok', () => {
    const replies = [conv(true), conv(true), conv(false)];
    const api = {
      chatConversation: vi.fn(() => of(replies.shift() ?? conv(false))),
      chatConversations: vi.fn(() => of({ short_id: 'L-TEST', items: [] })),
    };
    const store = setup(api);
    store.shortId.set('L-TEST');
    store.conversation.set(conv(true));
    store.refresh();
    expect(api.chatConversation).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(POLL_MS);
    expect(api.chatConversation).toHaveBeenCalledTimes(2);
    vi.advanceTimersByTime(POLL_MS);
    expect(api.chatConversation).toHaveBeenCalledTimes(3);
    expect(store.running()).toBeNull();
    vi.advanceTimersByTime(5 * POLL_MS);
    expect(api.chatConversation).toHaveBeenCalledTimes(3);           // stopped
    expect(api.chatConversations).toHaveBeenCalled();                // the list shows the new version
  });

  it('never writes on opening a listing: it opens the newest conversation, or none', () => {
    const api = (items: { id: string }[]) => ({
      chatResources: vi.fn(() => of(resources)), chatTurn: vi.fn(() => of({})), chatConversation: vi.fn(() => of(conv(false))),
      chatNew: vi.fn(() => of(conv(false))), chatConversations: vi.fn(() => of({ short_id: 'L-TEST', items })),
    });
    const empty = api([]);
    setup(empty).load('L-TEST');
    expect(empty.chatNew).not.toHaveBeenCalled();
    expect(empty.chatTurn).not.toHaveBeenCalled();
    TestBed.resetTestingModule();
    const existing = api([{ id: 'c1' }]);
    const store = setup(existing);
    store.load('L-TEST');
    expect(existing.chatTurn).not.toHaveBeenCalled();
    expect(store.conversation()?.id).toBe('c1');                     // reopened the newest
  });

  it('writes the first message with the options set before the conversation existed', () => {
    const api = {
      chatResources: vi.fn(() => of(resources)), chatConversations: vi.fn(() => of({ short_id: 'L-TEST', items: [] })),
      chatNew: vi.fn(() => of(conv(false))), chatTurn: vi.fn(() => of({})), chatConversation: vi.fn(() => of(conv(false))),
    };
    const store = setup(api);
    store.load('L-TEST');
    store.setControls({ pitch: true, tone: 'formal' });
    store.run('intro');
    expect(api.chatTurn).toHaveBeenCalledWith('c1', 'intro', { pitch: true, tone: 'formal' }, undefined);
    store.open('c1');
    expect(store.controls()).toEqual({ pitch: true, tone: 'formal' });         // and they stay the conversation's
    store.load('L-OTHR');
    expect(store.controls()).toEqual({});                                      // another listing starts from the defaults
  });

  it('keeps the controls per conversation in the browser', () => {
    const store = setup({ chatConversation: vi.fn(() => of(conv(false))) });
    store.conversation.set(conv(false));
    store.setControls({ tone: 'formal', model: 'haiku' });
    store.controls.set({});
    store.open('c1');
    expect(store.controls()).toEqual({ tone: 'formal', model: 'haiku' });
  });
});

describe('Chat components', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('shows [placeholders] as pills, and the kind of the message', () => {
    TestBed.configureTestingModule({ imports: [ChatMessage], providers: [provideRouter([]), { provide: ApiService, useValue: { sites: () => of({ items: [] }) } }] });
    const f = TestBed.createComponent(ChatMessage);
    const v = { id: 'v', turn_id: 't', version: 1, language: 'sv', body: 'Min katt är [age] år.', translation: null, translation_language: null,
      placeholders: ['[age]'], asked: [], note: null, created_at: '', kind: 'questions' } as MessageVersion;
    f.componentRef.setInput('versions', [v]);
    f.detectChanges();
    const pills = [...f.nativeElement.querySelectorAll('.fh-cph')].map((e) => (e as HTMLElement).textContent?.trim());
    expect(pills).toContain('[age]');
    expect((f.nativeElement as HTMLElement).querySelector('.fh-cbubble-head .fh-chipf')?.textContent).toContain('questions');
  });

  it('opens each ad of the listing on its site, open ones first', () => {
    TestBed.configureTestingModule({ imports: [ChatMessage], providers: [provideRouter([]),
      { provide: ApiService, useValue: { sites: () => of({ items: [{ slug: 'qasa', name: 'Qasa' }, { slug: 'blocket', name: 'Blocket' }] }) } }] });
    const store = TestBed.inject(ChatStore);
    store.resources.set({ ...resources, pack: { ...resources.pack, ad_status: [
      { site: 'blocket', status: 'gone', checked: '2026-12-01', url: 'https://www.blocket.se/annons/1' },
      { site: 'qasa', status: 'open', checked: '2026-12-13', url: 'https://qasa.com/se/sv/home/1' },
      { site: 'samtrygg', status: null, checked: null, url: null }] } });
    const f = TestBed.createComponent(ChatMessage);
    f.componentRef.setInput('versions', [{ id: 'v', turn_id: 't', version: 1, language: 'sv', body: 'Hej!', translation: null,
      translation_language: null, placeholders: [], asked: [], note: null, created_at: '', kind: 'message' } as MessageVersion]);
    f.detectChanges();
    const links = [...f.nativeElement.querySelectorAll('a.fh-copen')] as HTMLAnchorElement[];
    expect(links.map((a) => a.textContent?.trim())).toEqual(['Open on Qasa ↗', 'Open on Blocket ↗']);
    expect(links[0].href).toBe('https://qasa.com/se/sv/home/1');
    expect(links[0].target).toBe('_blank');
  });

  it('saves an edited section into contact.yaml, for every listing', () => {
    const chatSaveSection = vi.fn(() => of(resources));
    TestBed.configureTestingModule({ imports: [ChatResourcesPanel], providers: [provideRouter([]), { provide: ApiService, useValue: { chatSaveSection } }] });
    const store = TestBed.inject(ChatStore);
    store.resources.set(resources);
    store.shortId.set('L-TEST');
    const f = TestBed.createComponent(ChatResourcesPanel);
    f.detectChanges();
    const pets = ([...f.nativeElement.querySelectorAll('details.fh-ccard')] as HTMLElement[]).find((c) => c.textContent?.includes('Pets'))!;
    const edit = [...pets.querySelectorAll('button')].find((b) => b.textContent?.includes('Edit'))!;
    expect(edit.textContent?.trim()).toBe('✎ Edit');
    edit.click();
    f.detectChanges();
    const save = [...pets.querySelectorAll('button')].find((b) => b.textContent?.includes('Save'))!;
    expect(save.textContent?.trim()).toBe('Save to contact.yaml');
    save.click();
    expect(chatSaveSection).toHaveBeenCalledWith('L-TEST', 'pets', { yaml: '- name: Misse' });
  });

  it('summarises alerts and names the settings a turn changed', () => {
    const a = (kind: string, selected: boolean) => ({ kind, selected }) as never;
    expect(alertSummary([a('missing', true), a('contradiction', true), a('red_flag', false), a('answered', false)]))
      .toBe('2 to ask · 1 red flag · 1 answered');
    const t = (controls: object) => ({ controls }) as never;
    expect(changedControls(t({ tone: 'formal', model: 'haiku' }), t({ tone: 'friendly', model: 'haiku' }))).toEqual(['tone: formal']);
    expect(changedControls(t({ tone: 'formal' }), undefined)).toEqual([]);
    expect(changedControls(t({ mention_pets: true }), t({ mention_pets: false }))).toEqual(['pets: mentioned']);
    expect(changedControls(t({ pitch: true }), t({}))).toEqual(['simple message: best tenant']);
    expect(changedControls(t({ pitch: false }), t({}))).toEqual([]);
  });

  it('skips the pet questions while the pets are left out', () => {
    const q = (id: string, when: string, topic: string, keep: boolean | 'model') => ({ id, when, topic, text: id, keep, reason: 'r' });
    const qs = [q('pets', 'pets_not_confirmed', 'pets', true), q('viewing', 'always', 'viewing', true), q('cat_fee', 'not_stated', 'pets', 'model')];
    expect(petAware(qs, true)).toBe(qs);
    expect(petAware(qs, false).map((x) => x.keep)).toEqual([false, true, false]);
  });
});

describe('Chat help', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('has an entry for every ⓘ the chat panels render, and for its bubbles and panel', () => {
    TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: ApiService, useValue: { sites: () => of({ items: [] }) } }] });
    const store = TestBed.inject(ChatStore);
    store.resources.set(resources);
    store.shortId.set('L-TEST');
    store.functions.set([{ key: 'intro', label: 'Simple message', help: 'chat.fn.intro', schema: 'message', description: '' },
      { key: 'alerts', label: 'Find what to ask', help: 'chat.fn.alerts', schema: 'alerts', description: '' },
      { key: 'questions', label: 'Questions', help: 'chat.fn.questions', schema: 'message', description: '' },
      { key: 'message', label: 'Full message', help: 'chat.fn.message', schema: 'message', description: '' }]);
    const v = { id: 'v', turn_id: 't', version: 1, language: 'sv', body: 'Hej', translation: null, translation_language: null,
      placeholders: [], asked: [], note: null, created_at: '', kind: 'intro' } as MessageVersion;
    const rendered: [unknown, Record<string, unknown>][] = [[ChatResourcesPanel, {}], [ChatControlsPanel, {}], [ChatFunctions, {}],
      [ChatAlerts, { alerts: [] }], [ChatMessage, { versions: [v] }]];
    let infos = 0;
    for (const [cmp, inputs] of rendered) {
      const f = TestBed.createComponent(cmp as never);
      for (const [k, val] of Object.entries(inputs)) f.componentRef.setInput(k, val);
      f.detectChanges();
      const hosts = [...(f.nativeElement as HTMLElement).querySelectorAll('fh-info')];
      infos += hosts.length;
      expect(hosts.filter((h) => !h.querySelector('button.fh-info-btn')).length).toBe(0);   // an unknown id renders nothing
    }
    expect(infos).toBeGreaterThan(8);
    for (const id of ['chat.page', 'chat.session', 'chat.thread', 'chat.panel', 'bubble.chat-listing', 'bubble.chat-functions',
      'bubble.chat-conversations']) expect(HELP[id], id).toBeTruthy();
  });
});
