// The review banner's rules (decision 0064), one at a time. Each case starts
// from a site that qualifies and changes one fact, so a failing case names the
// rule that broke. The settings are on here only: nothing outside the tests
// sets REVIEW_ASK_*.
import { expect, it, describe } from 'vitest';
import { parseConfig, reviewAskSettings, ServerConfig } from '../../src/config.ts';
import {
  LIVE_DAYS,
  MIN_CHECK_INS,
  SNOOZE_DAYS,
  reviewAskDecision,
  type ReviewAskFacts,
} from '../../src/domain/review-ask.ts';

const DAY = 86_400_000;
const NOW = new Date('2026-12-13T12:00:00Z');
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY);
const ON = { url: 'https://www.g2.com/products/entrisa/reviews' };

/** A paying site, live 30 days, 40 check-ins, never answered: shown. */
const billed = (over: Partial<ReviewAskFacts> = {}): ReviewAskFacts => ({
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

describe('who', () => {
  it('shows to the owner of a qualifying site', () => {
    expect(reviewAskDecision(ON, billed())).toBe('show');
  });

  it.each(['admin', 'staff'] as const)('never to a %s', (role) => {
    expect(reviewAskDecision(ON, billed({ role }))).toBe('not_owner');
  });

  it('never on the demo site', () => {
    expect(reviewAskDecision(ON, billed({ isDemo: true }))).toBe('demo');
  });
});

describe('the switch', () => {
  it('is off with no settings (the flag off, or the URL empty or unset)', () => {
    expect(reviewAskDecision(null, billed())).toBe('off');
    expect(reviewAskDecision({ url: '' }, billed())).toBe('off');
  });

  const base = { DATABASE_URL: 'postgres://u:p@h/db' };
  const url = ON.url;
  it('is off by default', () => {
    const c = parseConfig(ServerConfig, base);
    expect(c.REVIEW_ASK_ENABLED).toBe(false);
    expect(c.REVIEW_ASK_URL).toBeUndefined();
    expect(reviewAskSettings(c)).toBeNull();
  });

  it('flag off: off, whatever the URL', () => {
    expect(reviewAskSettings(parseConfig(ServerConfig, { ...base, REVIEW_ASK_URL: url }))).toBe(
      null,
    );
    expect(
      reviewAskSettings(
        parseConfig(ServerConfig, { ...base, REVIEW_ASK_ENABLED: 'false', REVIEW_ASK_URL: url }),
      ),
    ).toBeNull();
  });

  it('empty or unset URL: off, even with the flag on', () => {
    for (const REVIEW_ASK_URL of [undefined, '', '   ']) {
      const env = {
        ...base,
        REVIEW_ASK_ENABLED: 'true',
        ...(REVIEW_ASK_URL === undefined ? {} : { REVIEW_ASK_URL }),
      };
      expect(reviewAskSettings(parseConfig(ServerConfig, env))).toBeNull();
    }
  });

  it('both set: on, with the URL', () => {
    const c = parseConfig(ServerConfig, {
      ...base,
      REVIEW_ASK_ENABLED: 'true',
      REVIEW_ASK_URL: url,
    });
    expect(reviewAskSettings(c)).toEqual({ url });
  });

  it('refuses to start with a URL that is not https, naming the setting', () => {
    for (const bad of ['http://www.g2.com/x', 'javascript:alert(1)', 'g2.com/x', 'ftp://g2.com']) {
      expect(() =>
        parseConfig(ServerConfig, { ...base, REVIEW_ASK_ENABLED: 'true', REVIEW_ASK_URL: bad }),
      ).toThrow(/REVIEW_ASK_URL/);
    }
  });

  it('refuses a flag that is not true or false', () => {
    expect(() => parseConfig(ServerConfig, { ...base, REVIEW_ASK_ENABLED: 'yes' })).toThrow(
      /REVIEW_ASK_ENABLED/,
    );
  });
});

describe('billing on', () => {
  it('never during the trial, however long and busy', () => {
    expect(
      reviewAskDecision(
        ON,
        billed({
          subscriptionStatus: 'trialing',
          subscriptionStartedAt: daysAgo(400),
          completedCheckIns: 999,
        }),
      ),
    ).toBe('trialing');
  });

  it.each(['past_due', 'unpaid'] as const)('never with an open billing problem: %s', (status) => {
    expect(reviewAskDecision(ON, billed({ subscriptionStatus: status }))).toBe('billing_problem');
  });

  it.each(['canceled', 'paused', 'incomplete', 'incomplete_expired'] as const)(
    'never when the plan is not running: %s',
    (status) => {
      expect(reviewAskDecision(ON, billed({ subscriptionStatus: status }))).toBe('not_active');
    },
  );

  it('never with no subscription at all', () => {
    expect(
      reviewAskDecision(ON, billed({ subscriptionStatus: null, subscriptionStartedAt: null })),
    ).toBe('no_subscription');
  });

  it(`counts the ${LIVE_DAYS} days from the subscription's start, not the account's creation`, () => {
    // An account made long ago that subscribed 20 days ago is not yet 21 days live.
    expect(
      reviewAskDecision(
        ON,
        billed({ orgCreatedAt: daysAgo(400), subscriptionStartedAt: daysAgo(20) }),
      ),
    ).toBe('too_new');
  });
});

describe(`live ${LIVE_DAYS}+ days`, () => {
  it('not a moment before', () => {
    const start = new Date(daysAgo(LIVE_DAYS).getTime() + 1);
    expect(reviewAskDecision(ON, billed({ subscriptionStartedAt: start }))).toBe('too_new');
  });

  it('from exactly 21 days', () => {
    expect(reviewAskDecision(ON, billed({ subscriptionStartedAt: daysAgo(LIVE_DAYS) }))).toBe(
      'show',
    );
  });
});

describe(`${MIN_CHECK_INS}+ completed check-ins`, () => {
  it('not at 24', () => {
    expect(reviewAskDecision(ON, billed({ completedCheckIns: MIN_CHECK_INS - 1 }))).toBe(
      'too_few_check_ins',
    );
  });

  it('from 25', () => {
    expect(reviewAskDecision(ON, billed({ completedCheckIns: MIN_CHECK_INS }))).toBe('show');
  });
});

describe('billing off (development, tests)', () => {
  const off = (over: Partial<ReviewAskFacts> = {}) =>
    billed({
      billingEnabled: false,
      subscriptionStatus: null,
      subscriptionStartedAt: null,
      ...over,
    });

  it('has no trial or billing problem, so live counts from the account’s creation', () => {
    expect(reviewAskDecision(ON, off())).toBe('show');
    expect(reviewAskDecision(ON, off({ orgCreatedAt: daysAgo(LIVE_DAYS - 1) }))).toBe('too_new');
  });

  it('ignores a stored subscription status it is not using', () => {
    expect(reviewAskDecision(ON, off({ subscriptionStatus: 'trialing' }))).toBe('show');
  });

  it('still needs the owner and 25 check-ins', () => {
    expect(reviewAskDecision(ON, off({ role: 'admin' }))).toBe('not_owner');
    expect(reviewAskDecision(ON, off({ completedCheckIns: 0 }))).toBe('too_few_check_ins');
  });
});

describe('the owner’s answers', () => {
  const answered = (a: NonNullable<ReviewAskFacts['answers']>, now = NOW) =>
    reviewAskDecision(ON, billed({ now, answers: a }));
  const after = (days: number) => new Date(NOW.getTime() + days * DAY);
  const snoozedUntil = after(SNOOZE_DAYS);

  it(`"Not now" hides it for ${SNOOZE_DAYS} days, then it comes back once`, () => {
    const once = { dismissals: 1, hiddenUntil: snoozedUntil, clickedAt: null };
    expect(answered(once)).toBe('snoozed');
    expect(answered(once, after(SNOOZE_DAYS - 1))).toBe('snoozed');
    expect(answered(once, new Date(snoozedUntil.getTime() - 1))).toBe('snoozed');
    expect(answered(once, snoozedUntil)).toBe('show');
  });

  it('a second "Not now": never again', () => {
    const twice = { dismissals: 2, hiddenUntil: snoozedUntil, clickedAt: null };
    expect(answered(twice, after(SNOOZE_DAYS + 1))).toBe('dismissed_twice');
    expect(answered(twice, after(3650))).toBe('dismissed_twice');
  });

  it('"Leave a review": never again, the same day or years later', () => {
    const clicked = { dismissals: 0, hiddenUntil: null, clickedAt: NOW };
    expect(answered(clicked)).toBe('clicked');
    expect(answered(clicked, after(3650))).toBe('clicked');
    // A click after one "Not now" ends it too.
    expect(answered({ dismissals: 1, hiddenUntil: NOW, clickedAt: after(61) }, after(200))).toBe(
      'clicked',
    );
  });
});
