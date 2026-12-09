// The follow-up rules (decision 0023): when each touch is due, when it may go,
// and every reason it must not. Pure functions, so every case is cheap.
import { describe, expect, it } from 'vitest';
import {
  NO_SIGNALS,
  planTouches,
  sendWindow,
  shouldSend,
  STALE_AFTER_MS,
  TOUCH_KEYS,
  type LeadFacts,
  type Signals,
  type TouchKey,
} from '../../src/leads/rules.ts';
import { localParts, nextLocalTime, zonedTime } from '../../src/leads/time.ts';

const DENVER = 'America/Denver';
const at = (iso: string) => new Date(iso);
const local = (d: Date, tz = DENVER) => {
  const p = localParts(d, tz);
  return `${String(p.month)}/${String(p.day)} ${String(p.hour)}:${String(p.minute).padStart(2, '0')}`;
};

const lead = (over: Partial<LeadFacts> = {}): LeadFacts => ({
  status: 'active',
  stopReason: null,
  timezone: DENVER,
  createdAt: at('2026-12-07T17:00:00Z'),
  emailSuppressed: false,
  phone: '+18015550123',
  smsConsentAt: at('2026-12-07T17:00:00Z'),
  phoneSuppressed: false,
  ...over,
});
const signals = (over: Partial<Signals> = {}): Signals => ({ ...NO_SIGNALS, ...over });
// Tuesday 10:00 in Denver: inside every window.
const NOON_ISH = at('2026-12-08T17:00:00Z');
const decide = (key: TouchKey, s: Signals, l = lead(), now = NOON_ISH, dueAt = now) =>
  shouldSend(l, { key, dueAt }, s, now, { smsEnabled: true });
const reason = (d: ReturnType<typeof decide>) => (d.send ? 'send' : d.reason);

describe('local time', () => {
  it('lands on 9:00 local across both daylight-saving changes', () => {
    // Spring forward (Sunday March 8, 2026): 9:00 MDT is 15:00Z.
    expect(nextLocalTime(at('2026-03-07T22:00:00Z'), DENVER, 9).toISOString()).toBe(
      '2026-03-08T15:00:00.000Z',
    );
    // Fall back (Sunday November 1, 2026): 9:00 MST is 16:00Z.
    expect(nextLocalTime(at('2026-10-31T22:00:00Z'), DENVER, 9).toISOString()).toBe(
      '2026-11-01T16:00:00.000Z',
    );
    expect(zonedTime('Europe/Madrid', 2026, 7, 1, 9).toISOString()).toBe(
      '2026-07-01T07:00:00.000Z',
    );
  });
});

describe('scheduling', () => {
  it('puts each follow-up at 9:00 local, the right number of days after its step', () => {
    const plan = planTouches(
      lead(),
      signals({
        confirmedAt: at('2026-12-07T18:00:00Z'),
        trialStartedAt: at('2026-12-08T20:00:00Z'),
        trialEnd: at('2026-12-22T20:00:00Z'),
        status: 'trialing',
      }),
      NOON_ISH,
    );
    expect(Object.fromEntries(plan.map((p) => [p.key, local(p.dueAt)]))).toEqual({
      'V1-E2': '12/9 9:00', // sign-up + 1 day, then the next 9:00
      'V1-E3': '12/9 9:00', // confirmed + 1 day
      'V1-E4': '12/11 9:00', // trial start + 2 days
      'V1-E5': '12/19 9:00', // trial end - 3 days
    });
    expect(plan.every((p) => !p.tooLate)).toBe(true);
  });

  it('marks the before-the-trial-ends email too late if the trial is first seen after it', () => {
    const plan = planTouches(
      lead(),
      signals({ trialEnd: at('2026-12-09T20:00:00Z'), status: 'trialing' }),
      NOON_ISH,
    );
    expect(plan.find((p) => p.key === 'V1-E5')?.tooLate).toBe(true);
  });
});

describe('send windows, in the lead’s own zone', () => {
  it('follow-up email 8:00 to 18:00, any day; held to 8:00 otherwise', () => {
    const early = at('2026-12-13T14:59:00Z'); // Sunday 7:59 MST
    expect(sendWindow(DENVER, 'V1-E2', early)).toEqual({
      open: false,
      opens: at('2026-12-13T15:00:00Z'),
    });
    expect(sendWindow(DENVER, 'V1-E2', at('2026-12-13T15:00:00Z')).open).toBe(true);
    const evening = sendWindow(DENVER, 'V1-E3', at('2026-12-14T01:00:00Z')); // Sun 18:00
    expect(evening.open ? null : local(evening.opens)).toBe('12/14 8:00');
  });

  it('never holds the instant email, at any hour', () => {
    expect(sendWindow(DENVER, 'V1-E1', at('2026-12-08T10:00:00Z')).open).toBe(true); // 3:00
    expect(reason(decide('V1-E1', NO_SIGNALS, lead(), at('2026-12-08T10:00:00Z')))).toBe('send');
  });

  it('the text 9:00 to 19:30, Monday to Saturday', () => {
    const late = sendWindow(DENVER, 'V1-SMS1', at('2026-12-13T02:30:00Z')); // Sat 19:30
    expect(late.open ? null : local(late.opens)).toBe('12/14 9:00'); // Monday, not Sunday
    expect(sendWindow(DENVER, 'V1-SMS1', at('2026-12-13T02:29:00Z')).open).toBe(true);
    expect(sendWindow(DENVER, 'V1-SMS1', at('2026-12-13T18:00:00Z')).open).toBe(false); // Sun
  });

  it('skips a touch more than 36 hours late, and one the window would push past that', () => {
    const due = new Date(NOON_ISH.getTime() - STALE_AFTER_MS - 60_000);
    expect(reason(decide('V1-E2', NO_SIGNALS, lead(), NOON_ISH, due))).toBe('stale');
    // Due 35h ago, now 19:00: the window opens tomorrow at 8:00, past 36 hours.
    const evening = at('2026-12-09T02:00:00Z');
    const nearlyStale = new Date(evening.getTime() - 35 * 3_600_000);
    expect(reason(decide('V1-E2', NO_SIGNALS, lead(), evening, nearlyStale))).toBe('stale');
    const fresh = decide('V1-E2', NO_SIGNALS, lead(), evening, evening);
    expect(fresh).toMatchObject({ send: false, skip: false, reason: 'outside_window' });
  });
});

describe('a step done skips only its own email', () => {
  const trial = { status: 'trialing', trialStartedAt: NOON_ISH, trialEnd: NOON_ISH };
  it.each([
    ['V1-E2', signals({ confirmedAt: NOON_ISH }), 'confirmed'],
    ['V1-E3', signals(), 'not_confirmed'],
    ['V1-E3', signals({ confirmedAt: NOON_ISH, ...trial }), 'trial_started'],
    ['V1-E4', signals({ ...trial, firstVisitorAt: NOON_ISH }), 'first_visitor'],
    ['V1-E4', signals(), 'trial_not_running'],
    ['V1-E5', signals({ ...trial, cancelAtPeriodEnd: true }), 'trial_not_running'],
  ] as const)('%s with %o: %s', (key, s, expected) => {
    expect(reason(decide(key, s))).toBe(expected);
  });

  it('and with nothing done, each goes', () => {
    expect(reason(decide('V1-E2', signals()))).toBe('send');
    expect(reason(decide('V1-E3', signals({ confirmedAt: NOON_ISH })))).toBe('send');
    expect(reason(decide('V1-E4', signals(trial)))).toBe('send');
    expect(reason(decide('V1-E5', signals(trial)))).toBe('send');
  });
});

describe('what stops everything', () => {
  it.each(['replied', 'paid', 'unsubscribed', 'bounced', 'complaint', 'manual'])(
    'a lead stopped for %s gets nothing more, on any channel',
    (why) => {
      for (const key of TOUCH_KEYS)
        expect(reason(decide(key, signals(), lead({ status: 'stopped', stopReason: why })))).toBe(
          `stopped:${why}`,
        );
    },
  );

  it('paying skips every follow-up, even before the lead is marked stopped', () => {
    for (const key of TOUCH_KEYS)
      expect(reason(decide(key, signals({ status: 'active', confirmedAt: NOON_ISH })))).toBe(
        'paid',
      );
  });

  it('a trial that ended or was cancelled skips the trial emails', () => {
    for (const status of ['canceled', 'incomplete_expired', 'unpaid', 'paused'])
      for (const key of ['V1-E4', 'V1-E5'] as const)
        expect(reason(decide(key, signals({ status, confirmedAt: NOON_ISH })))).toBe(
          'trial_not_running',
        );
    expect(reason(decide('V1-E3', signals({ status: 'canceled', confirmedAt: NOON_ISH })))).toBe(
      'trial_started',
    );
  });

  it('a suppressed address gets no email, a suppressed number no text', () => {
    expect(reason(decide('V1-E1', signals(), lead({ emailSuppressed: true })))).toBe('suppressed');
    expect(reason(decide('V1-SMS1', signals(), lead({ phoneSuppressed: true })))).toBe(
      'suppressed',
    );
  });
});
