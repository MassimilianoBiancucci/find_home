import { ChangeDetectionStrategy, Component, ElementRef, computed, inject, input, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Feedback, FeedbackGuess } from '../models';
import { TagsStore } from '../services/tags.store';

type Polarity = 'like' | 'neutral' | 'dislike';

/** The value the Feedback column sorts by: your feedback (like 1, neutral 0.5, dislike 0), else the guess's p(like). */
export function feedbackRank(last: Pick<Feedback, 'polarity'> | null | undefined, guess: FeedbackGuess | null | undefined): number | null {
  if (last) return last.polarity === 'like' ? 1 : last.polarity === 'dislike' ? 0 : 0.5;
  return guess ? guess.p_like : null;
}

/**
 * A home's feedback in a list: a glowing badge with the polarity, your own (solid) or the guess of it (dashed and
 * empty). Hover, focus or click shows a card: for yours, the good and the wrong tags, your note and
 * when; for a guess, how sure it is (a like meter), the auto tags the home's facts tick (marked A), the tags it
 * expects and the judged homes most alike.
 * Fixed-positioned, so table overflow never clips it.
 */
@Component({
  selector: 'fh-feedback-tip',
  imports: [DatePipe],
  changeDetection: ChangeDetectionStrategy.OnPush,
  template: `
  @if (polarity(); as p) {
    <button type="button" [class]="'fh-fbk t-' + p" [class.guess]="!last()" [attr.aria-label]="aria()" [attr.aria-expanded]="open()"
      (mouseenter)="show()" (mouseleave)="hide()" (focus)="show()" (blur)="hide()" (click)="$event.stopPropagation(); open() ? hide() : show()">
      <i class="fh-fbk-dot"></i>{{ p }}</button>
    @if (open()) {
      <div class="fh-info-pop fh-fbk-pop" role="tooltip" [style.top.px]="pos().top" [style.left.px]="pos().left">
        @if (last(); as f) {
          <div class="fh-info-title">Your feedback <span [class]="'fh-fbk sm t-' + p"><i class="fh-fbk-dot"></i>{{ p }}</span>
            <span class="fh-fbk-when">{{ f.at | date: 'd MMM y' }}</span></div>
          @if (good().length) { <div class="fh-fbk-row"><span class="fh-fbk-l">good</span>
            @for (t of good(); track t.key) { <span class="fh-fbk-tag yes">{{ t.label }}</span> }</div> }
          @if (wrong().length) { <div class="fh-fbk-row"><span class="fh-fbk-l">wrong</span>
            @for (t of wrong(); track t.key) { <span class="fh-fbk-tag no">{{ t.label }}</span> }</div> }
          @if (f.note) { <blockquote class="fh-fbk-note">{{ f.note }}</blockquote> }
          @if (!good().length && !wrong().length && !f.note) { <div class="small text-body-secondary">No tags or note.</div> }
          @if (f.actor && f.actor !== 'user') { <div class="small text-body-secondary mt-1">set by {{ f.actor }}</div> }
        } @else if (guess(); as g) {
          <div class="fh-info-title">Guess <span [class]="'fh-fbk sm guess t-' + p"><i class="fh-fbk-dot"></i>{{ p }}</span>
            <span class="fh-fbk-when">from the {{ g.n }} homes you judged</span></div>
          <div class="fh-fbk-meter" [attr.aria-label]="pct(g.p_like) + '% like'">
            <div class="fh-fbk-bar"><i class="fh-fbk-mark" [style.left.%]="g.p_like * 100"></i></div>
            <div class="fh-fbk-scale"><span>dislike</span><b>{{ pct(g.p_like) }}% like</b><span>like</span></div>
          </div>
          @if (autoTags().length) {
            <div class="fh-fbk-sec">Auto tags <span class="fh-fbk-why">from the home's facts, not guessed</span></div>
            <div class="fh-fbk-row">
              @for (t of autoTags(); track t.key) {
                <span [class]="'fh-fbk-tag ' + (t.neg ? 'no' : 'yes')" title="Auto: ticked from the listing's facts (tags.yaml auto_tags)">{{ t.label }}<b class="fh-fbk-a" aria-label="auto">A</b></span>
              }
            </div>
          }
          @if (guessTags().length) {
            <div class="fh-fbk-sec">Guessed tags <span class="fh-fbk-why">from the homes you judged</span></div>
            @for (t of guessTags(); track t.key) {
              <div class="fh-fbk-prow"><span [class]="'fh-fbk-tag ' + (t.neg ? 'no' : 'yes')">{{ t.label }}</span>
                <span class="fh-fbk-pbar"><i [class.no]="t.neg" [style.width.%]="t.p * 100"></i></span><span class="fh-fbk-pv">{{ pct(t.p) }}%</span></div>
            }
          }
          @if (g.neighbours.length) {
            <div class="fh-fbk-sec">Most alike</div>
            @for (n of g.neighbours; track n.short_id) {
              <div class="fh-fbk-prow"><span class="fh-id-badge sm">{{ n.short_id }}</span><span [class]="'fh-fbk sm t-' + n.label"><i class="fh-fbk-dot"></i>{{ n.label }}</span>
                <span class="fh-fbk-pbar"><i class="sim" [style.width.%]="n.similarity * 100"></i></span><span class="fh-fbk-pv">{{ pct(n.similarity) }}%</span></div>
            }
          }
          <div class="small text-body-secondary mt-1">Nothing is saved: open the home to give your own feedback.</div>
        }
      </div>
    }
  }`,
  host: { class: 'fh-fbk-host' },
})
export class FeedbackTip {
  readonly last = input<Feedback | null>(null);
  readonly guess = input<FeedbackGuess | null>(null);
  /** The tags the home's facts tick (tags.yaml auto_tags), shown with the guess and marked A. */
  readonly auto = input<string[]>([]);
  private tags = inject(TagsStore);
  private el = inject(ElementRef<HTMLElement>);
  protected open = signal(false);
  protected pos = signal({ top: 0, left: 0 });
  protected polarity = computed<Polarity | null>(() => this.last()?.polarity ?? this.guess()?.polarity ?? null);
  private labelled = computed(() => (this.last()?.tags ?? []).map((k) => ({ key: k, label: this.tags.label(k), neg: this.tags.isNegative(k) })));
  protected good = computed(() => this.labelled().filter((t) => !t.neg));
  protected wrong = computed(() => this.labelled().filter((t) => t.neg));
  protected autoTags = computed(() => this.auto().map((k) => ({ key: k, label: this.tags.label(k), neg: this.tags.isNegative(k) })));
  protected guessTags = computed(() => (this.guess()?.tags ?? []).map((t) => ({ ...t, label: this.tags.label(t.key), neg: this.tags.isNegative(t.key) })));
  protected aria = computed(() => (this.last() ? 'Your feedback: ' : 'Guessed feedback: ') + this.polarity());
  protected pct = (v: number) => Math.round(v * 100);


  protected show(): void {
    const r = (this.el.nativeElement as HTMLElement).getBoundingClientRect();
    const w = 320, h = this.last() ? 170 : 300, vw = window.innerWidth, vh = window.innerHeight;
    const left = Math.max(8, Math.min(r.left + r.width / 2 - w / 2, vw - w - 8));
    const top = r.bottom + 6 + h > vh && r.top > vh / 2 ? Math.max(8, r.top - 6 - h) : r.bottom + 6;
    this.pos.set({ top, left });
    this.open.set(true);
  }
  protected hide(): void { this.open.set(false); }
}
