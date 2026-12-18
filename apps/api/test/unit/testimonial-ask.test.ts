// The testimonial prompt's rules (decision 0103). Who is asked is the G2
// banner's rule set, reused whole: checked here against every one of its
// rules, so a rule added to one later is a failure until the other agrees.
// Then the prompt's own dismiss, cooldown and end, and how it keeps out of the
// G2 banner's way, with the G2 banner off and on.
import { TestimonialAnswer } from '@app/shared';
import { describe, expect, it } from 'vitest';
import {
  LIVE_DAYS,
  MIN_CHECK_INS,
  SNOOZE_DAYS,
  ownerAskEligibility,
  reviewAskDecision,
  type ReviewAskFacts,
} from '../../src/domain/review-ask.ts';
import { AFTER_G2_DAYS, testimonialAskDecision } from '../../src/domain/testimonial-ask.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-12-18T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const daysOn = (n: number) => new Date(NOW.getTime() + n * DAY);
const G2 = { url: 'https://www.g2.com/products/entrisa/reviews' };

/** A paying site, live 30 days, 40 check-ins, never asked anything: eligible. */
const site = (over: Partial<ReviewAskFacts> = {}): ReviewAskFacts => ({
  now: NOW,
  role: 'owner',
  isDemo: false,
  billingEnabled: true,
  orgCreatedAt: daysAgo(90),
  subscriptionStatus: 'active',
  subscriptionStartedAt: daysAgo(30),
  completedCheckIns: 40,
  answers: null,
  testimonial: null,
  ...over,
});

/** One fact changed per case, each failing exactly one eligibility rule. */
const INELIGIBLE: [string, Partial<ReviewAskFacts>][] = [
  ['an admin', { role: 'admin' }],
  ['staff', { role: 'staff' }],
  ['the demo', { isDemo: true }],
  ['no subscription', { subscriptionStatus: null, subscriptionStartedAt: null }],
  [
    'trialing, however long',
    { subscriptionStatus: 'trialing', subscriptionStartedAt: daysAgo(400) },
  ],
  ['past_due', { subscriptionStatus: 'past_due' }],
  ['unpaid', { subscriptionStatus: 'unpaid' }],
  ['canceled', { subscriptionStatus: 'canceled' }],
  ['paused', { subscriptionStatus: 'paused' }],
  ['incomplete', { subscriptionStatus: 'incomplete' }],
  [`live ${LIVE_DAYS - 1} days`, { subscriptionStartedAt: daysAgo(LIVE_DAYS - 1) }],
  [`${MIN_CHECK_INS - 1} check-ins`, { completedCheckIns: MIN_CHECK_INS - 1 }],
  [
    'billing off, account too new',
    { billingEnabled: false, subscriptionStatus: null, orgCreatedAt: daysAgo(LIVE_DAYS - 1) },
  ],
];

describe('who and when: the G2 banner’s rules, exactly', () => {
  it('shows to the owner of a qualifying site, with the G2 banner off', () => {
    expect(testimonialAskDecision(null, site())).toBe('show');
  });

  it.each(INELIGIBLE)('never: %s (the same answer the G2 banner gives)', (_name, over) => {
    const f = site(over);
    const rule = ownerAskEligibility(f);
    expect(rule).not.toBe('eligible');
    expect(testimonialAskDecision(null, f)).toBe(rule);
    expect(testimonialAskDecision(G2, f)).toBe(rule);
    expect(reviewAskDecision(G2, f)).toBe(rule);
  });

  it('billing off: live from the account’s creation, like the G2 banner', () => {
    const off = site({
      billingEnabled: false,
      subscriptionStatus: null,
      subscriptionStartedAt: null,
    });
    expect(testimonialAskDecision(null, off)).toBe('show');
  });

  it(`from exactly ${LIVE_DAYS} days and ${MIN_CHECK_INS} check-ins`, () => {
    const f = site({ subscriptionStartedAt: daysAgo(LIVE_DAYS), completedCheckIns: MIN_CHECK_INS });
    expect(testimonialAskDecision(null, f)).toBe('show');
  });
});

describe('dismiss, cooldown and end', () => {
  const answered = (t: Partial<NonNullable<ReviewAskFacts['testimonial']>>) =>
    site({ testimonial: { dismissals: 0, hiddenUntil: null, sentAt: null, ...t } });

  it(`one "Not now": hidden for ${SNOOZE_DAYS} days, then back`, () => {
    expect(testimonialAskDecision(null, answered({ dismissals: 1, hiddenUntil: daysOn(1) }))).toBe(
      'snoozed',
    );
    expect(testimonialAskDecision(null, answered({ dismissals: 1, hiddenUntil: NOW }))).toBe(
      'show',
    );
  });

  it('a second "Not now" ends it for good', () => {
    expect(
      testimonialAskDecision(null, answered({ dismissals: 2, hiddenUntil: daysAgo(3650) })),
    ).toBe('dismissed_twice');
  });

  it('a send ends it for good', () => {
    expect(testimonialAskDecision(null, answered({ sentAt: daysAgo(3650) }))).toBe('sent');
  });

  it('the G2 banner’s own answers never end or hide it', () => {
    const g2Done = site({
      answers: { dismissals: 2, hiddenUntil: daysAgo(400), clickedAt: daysAgo(400) },
    });
    expect(testimonialAskDecision(null, g2Done)).toBe('show');
  });
});

describe('never with the G2 banner', () => {
  it('the G2 banner, when it would show, goes first', () => {
    expect(reviewAskDecision(G2, site())).toBe('show');
    expect(testimonialAskDecision(G2, site())).toBe('g2_first');
  });

  it(`waits ${AFTER_G2_DAYS} days after the owner last answered the G2 banner`, () => {
    // "Not now" on the G2 banner 10 days ago: its 60 days are still running.
    const notNow = (daysSince: number) =>
      site({
        answers: { dismissals: 1, hiddenUntil: daysOn(SNOOZE_DAYS - daysSince), clickedAt: null },
      });
    expect(testimonialAskDecision(G2, notNow(10))).toBe('g2_just_asked');
    expect(testimonialAskDecision(G2, notNow(AFTER_G2_DAYS))).toBe('show');
    const clicked = (daysSince: number) =>
      site({ answers: { dismissals: 0, hiddenUntil: null, clickedAt: daysAgo(daysSince) } });
    expect(testimonialAskDecision(G2, clicked(AFTER_G2_DAYS - 1))).toBe('g2_just_asked');
    expect(testimonialAskDecision(G2, clicked(AFTER_G2_DAYS))).toBe('show');
  });

  it('with the G2 banner off, nothing of it is in the way', () => {
    expect(testimonialAskDecision(null, site())).toBe('show');
    expect(testimonialAskDecision({ url: '' }, site())).toBe('show');
  });

  it('no state of the testimonial prompt changes the G2 banner (no review gating)', () => {
    const states: ReviewAskFacts['testimonial'][] = [
      null,
      { dismissals: 1, hiddenUntil: daysOn(30), sentAt: null },
      { dismissals: 2, hiddenUntil: daysAgo(1), sentAt: null },
      { dismissals: 0, hiddenUntil: null, sentAt: daysAgo(1) },
    ];
    for (const testimonial of states)
      expect(reviewAskDecision(G2, site({ testimonial }))).toBe('show');
  });
});

describe('the answer’s shape', () => {
  it('a positive rating: quote and who said it optional, consent required and explicit', () => {
    expect(TestimonialAnswer.parse({ action: 'sent', rating: 'good', okToPublish: false })).toEqual(
      {
        action: 'sent',
        rating: 'good',
        okToPublish: false,
      },
    );
    expect(() => TestimonialAnswer.parse({ action: 'sent', rating: 'good' })).toThrow();
    // Blank is not given.
    expect(
      TestimonialAnswer.parse({ action: 'sent', rating: 'good', quote: '   ', okToPublish: true }),
    ).toMatchObject({ quote: undefined });
  });

  it('any other rating: private feedback, and nothing about publishing', () => {
    for (const rating of ['okay', 'poor']) {
      expect(TestimonialAnswer.parse({ action: 'sent', rating, feedback: 'Faster' })).toEqual({
        action: 'sent',
        rating,
        feedback: 'Faster',
      });
      expect(() =>
        TestimonialAnswer.parse({ action: 'sent', rating, feedback: 'x', okToPublish: true }),
      ).toThrow();
      expect(() => TestimonialAnswer.parse({ action: 'sent', rating, quote: 'x' })).toThrow();
    }
  });

  it('refuses an unknown rating, and text over its limit', () => {
    expect(() => TestimonialAnswer.parse({ action: 'sent', rating: 'great' })).toThrow();
    expect(() =>
      TestimonialAnswer.parse({
        action: 'sent',
        rating: 'good',
        quote: 'x'.repeat(301),
        okToPublish: false,
      }),
    ).toThrow();
    expect(() =>
      TestimonialAnswer.parse({ action: 'sent', rating: 'poor', feedback: 'x'.repeat(1001) }),
    ).toThrow();
  });
});
