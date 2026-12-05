import { Component, DestroyRef, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { Subject, debounceTime, switchMap } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { InfoButton } from '../../components/info';
import { Listing } from '../../models';
import { ApiService } from '../../services/api.service';
import { ChatStore } from './chat.store';

/** Left bubble: pick the listing the chat is about, by id or address. */
@Component({
  selector: 'fh-chat-listing',
  imports: [FormsModule],
  template: `
  @if (store.shortId(); as id) { <div class="mb-1"><span class="fh-mono fw-bold">{{ id }}</span>
    @if (store.resources(); as r) { <span class="small text-body-secondary"> · {{ r.pack.title }}</span> }</div> }
  <input class="form-control form-control-sm" placeholder="L-… or an address" aria-label="Find a listing" [(ngModel)]="q"
    (ngModelChange)="search$.next($event)" (keydown.enter)="pickFirst()" />
  @if (hits().length) {
    <div class="fh-chits">
      @for (l of hits(); track l.short_id) {
        <button type="button" class="fh-chit" (click)="pick(l.short_id)"><span class="fh-mono">{{ l.short_id }}</span>
          <span class="text-truncate">{{ l.address_raw || l.title }}</span></button>
      }
    </div>
  }`,
})
export class ChatListingPicker {
  protected store = inject(ChatStore);
  private api = inject(ApiService);
  private router = inject(Router);
  protected q = '';
  protected hits = signal<Listing[]>([]);
  protected search$ = new Subject<string>();

  constructor() {
    this.search$.pipe(debounceTime(250), switchMap((q) => this.api.listings({ q: q.trim() || undefined, limit: 8, closed: 'include' })),
      takeUntilDestroyed(inject(DestroyRef))).subscribe({ next: (r) => this.hits.set(this.q.trim() ? r.items.slice(0, 8) : []) });
  }
  protected pick(id: string): void { this.q = ''; this.hits.set([]); this.router.navigate(['/chat', id]); }
  protected pickFirst(): void {
    const exact = /^L-[A-Z0-9]{4}$/i.test(this.q.trim()) ? this.q.trim().toUpperCase() : this.hits()[0]?.short_id;
    if (exact) this.pick(exact);
  }
}

/** Left bubble: what the chat can do for the loaded listing. */
@Component({
  selector: 'fh-chat-functions',
  imports: [InfoButton],
  template: `
  @for (f of store.functions(); track f.key) {
    <div class="fh-cfn">
      <button type="button" class="fh-btn-ghost" [disabled]="!store.shortId() || store.busy()" (click)="store.run(f.key)">● {{ f.label }}</button>
      <fh-info [id]="f.help" />
    </div>
  }
  <div class="small text-body-secondary mt-1">One listing at a time, on request. More functions later.</div>`,
})
export class ChatFunctions { protected store = inject(ChatStore); }

/** Left bubble: the listing's conversations, newest first, and New chat. */
@Component({
  selector: 'fh-chat-conversations',
  imports: [DatePipe],
  template: `
  @for (c of store.conversations(); track c.id) {
    <button type="button" class="fh-cconv" [class.active]="store.conversation()?.id === c.id" (click)="store.open(c.id)">
      <span>{{ c.created_at | date: 'd MMM HH:mm' }}</span>
      <span class="small text-body-secondary">{{ c.versions ? 'v' + c.versions : c.turns + ' turn' + (c.turns === 1 ? '' : 's') }}
        @if (c.sent_version) { · sent ✓ } · {{ '$' + (+c.cost_usd).toFixed(3) }}</span>
    </button>
  } @empty { <div class="small text-body-secondary">No conversation yet.</div> }
  <button type="button" class="fh-btn-ghost mt-2" [disabled]="!store.shortId() || store.busy()" (click)="store.newChat()"
    title="A new conversation, with a new Claude session">+ New chat</button>`,
})
export class ChatConversations { protected store = inject(ChatStore); }
