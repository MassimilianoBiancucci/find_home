import { TestBed } from '@angular/core/testing';
import { describe, expect, it } from 'vitest';
import { Feedback, FeedbackGuess } from '../models';
import { ApiService } from '../services/api.service';
import { TagsStore } from '../services/tags.store';
import { FeedbackTip, feedbackRank } from './feedback-tip';

const mine: Feedback = { polarity: 'dislike', tags: ['bright', 'too_small'], note: 'Dark stairwell', actor: 'user', at: '2026-12-06T10:00:00Z' };
const guess: FeedbackGuess = { polarity: 'like', p_like: 0.72, n: 38, weight: 4.1, tags: [{ key: 'bright', p: 0.6 }],
  neighbours: [{ short_id: 'L-AAAA', label: 'like', similarity: 0.81 }, { short_id: 'L-BBBB', label: 'dislike', similarity: 0.4 }] };

function make(inputs: Record<string, unknown>) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({ imports: [FeedbackTip], providers: [{ provide: ApiService, useValue: {} }] });
  TestBed.inject(TagsStore).config.set({ statuses: { default: [] }, tags: { positive: { bright: { label: 'Bright' } },
    negative: { too_small: { label: 'Too small' } } } } as never);
  const f = TestBed.createComponent(FeedbackTip);
  for (const [k, v] of Object.entries(inputs)) f.componentRef.setInput(k, v);
  f.detectChanges();
  return f;
}
const open = (f: ReturnType<typeof make>) => {
  (f.nativeElement as HTMLElement).querySelector('button')!.dispatchEvent(new MouseEvent('mouseenter'));
  f.detectChanges();
  return (f.nativeElement as HTMLElement).querySelector('.fh-fbk-pop') as HTMLElement;
};

describe('fh-feedback-tip', () => {
  it('shows your feedback as a solid badge, its good and wrong tags and your note on hover', () => {
    const f = make({ last: mine, guess: null });
    const btn = (f.nativeElement as HTMLElement).querySelector('button')!;
    expect(btn.classList).toContain('t-dislike');
    expect(btn.classList).not.toContain('guess');
    const pop = open(f);
    expect([...pop.querySelectorAll('.fh-fbk-tag.yes')].map((e) => e.textContent?.trim())).toEqual(['Bright']);
    expect([...pop.querySelectorAll('.fh-fbk-tag.no')].map((e) => e.textContent?.trim())).toEqual(['Too small']);
    expect(pop.querySelector('.fh-fbk-note')!.textContent).toContain('Dark stairwell');
  });

  it('marks a guess, and shows how sure it is, its tags and the homes most alike', () => {
    const f = make({ last: null, guess, auto: ['too_small'] });
    const btn = (f.nativeElement as HTMLElement).querySelector('button')!;
    expect(btn.classList).toContain('guess');
    expect(btn.textContent?.trim()).toBe('like');                      // dashed, no extra tag
    const pop = open(f);
    expect(pop.textContent).toContain('72% like');
    expect(pop.textContent).toContain('from the 38 homes you judged');
    expect((pop.querySelector('.fh-fbk-mark') as HTMLElement).style.left).toBe('72%');
    expect([...pop.querySelectorAll('.fh-id-badge')].map((e) => e.textContent)).toEqual(['L-AAAA', 'L-BBBB']);
    const auto = [...pop.querySelectorAll('.fh-fbk-a')].map((a) => a.parentElement!);
    expect(auto.map((t) => t.textContent)).toEqual(['Too smallA']);       // the auto tag, marked A
    expect(auto[0].classList).toContain('no');
    expect(pop.textContent).toContain('from the home\'s facts, not guessed');
  });

  it('renders nothing without feedback or a guess, and sorts liked first', () => {
    expect((make({ last: null, guess: null }).nativeElement as HTMLElement).querySelector('button')).toBeNull();
    expect([feedbackRank(mine, null), feedbackRank({ polarity: 'like' }, guess), feedbackRank(null, guess), feedbackRank(null, null)])
      .toEqual([0, 1, 0.72, null]);
  });
});
