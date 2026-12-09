// When each touch is due, when it may go, and when it must not (decision 0023).
// Pure functions: every skip and stop rule lives in shouldSend, and is
// evaluated again at send time, not only when a touch is scheduled.
import { DAY_MS, HOUR_MS, localParts, nextLocalTime, onLocalDate } from './time.ts';

export const TOUCH_KEYS = ['V1-E1', 'V1-E2', 'V1-E3', 'V1-E4', 'V1-E5', 'V1-SMS1'] as const;
export type TouchKey = (typeof TOUCH_KEYS)[number];
export type EmailKey = Exclude<TouchKey, 'V1-SMS1'>;
export type Channel = 'email' | 'sms';

export const channelOf = (key: TouchKey): Channel => (key === 'V1-SMS1' ? 'sms' : 'email');

/** What the rules need to know about a lead. */
export interface LeadFacts {
  status: 'active' | 'stopped';
  stopReason: string | null;
  timezone: string;
  createdAt: Date;
  /** The address is on the never-again list (unsubscribe, bounce, complaint). */
  emailSuppressed: boolean;
  /** For the one text. */
  phone: string | null;
  smsConsentAt: Date | null;
  phoneSuppressed: boolean;
}

/** Where the site is in getting started, from app.growth_lead_signals. */
export interface Signals {
  confirmedAt: Date | null;
  trialStartedAt: Date | null;
  trialEnd: Date | null;
  status: string | null;
  cancelAtPeriodEnd: boolean;
  firstVisitorAt: Date | null;
}

export const NO_SIGNALS: Signals = {
  confirmedAt: null,
  trialStartedAt: null,
  trialEnd: null,
  status: null,
  cancelAtPeriodEnd: false,
  firstVisitorAt: null,
};

export interface StepState {
  confirmed: boolean;
  trialStarted: boolean;
  firstVisitor: boolean;
  /** Subscription active: they pay. Every follow-up stops. */
  paid: boolean;
  /** Cancelled, expired, unpaid or paused: the trial is over without paying. */
  ended: boolean;
  /** Trialing and not set to cancel. */
  trialRunning: boolean;
}

const ENDED = new Set(['canceled', 'incomplete_expired', 'unpaid', 'paused']);

export function stepState(signals: Signals): StepState {
  return {
    confirmed: signals.confirmedAt !== null,
    trialStarted: signals.trialStartedAt !== null || signals.status !== null,
    firstVisitor: signals.firstVisitorAt !== null,
    paid: signals.status === 'active',
    ended: signals.status !== null && ENDED.has(signals.status),
    trialRunning: signals.status === 'trialing' && !signals.cancelAtPeriodEnd,
  };
}

/** A touch more than this late is skipped, never sent late. */
export const STALE_AFTER_MS = 36 * HOUR_MS;

/**
 * Whether the channel may be used now in the lead's own zone, and if not,
 * when it opens. Follow-up email: 8:00 to 18:00, any day. The text: 9:00 to
 * 19:30, Monday to Saturday. The instant email (V1-E1) is exempt: it answers
 * the person's own action.
 */
export function sendWindow(
  timezone: string,
  key: TouchKey,
  now: Date,
): { open: true } | { open: false; opens: Date } {
  if (key === 'V1-E1') return { open: true };
  const p = localParts(now, timezone);
  const minutes = p.hour * 60 + p.minute;
  if (channelOf(key) === 'email') {
    if (minutes >= 8 * 60 && minutes < 18 * 60) return { open: true };
    return { open: false, opens: nextLocalTime(now, timezone, 8) };
  }
  const weekday = p.weekday >= 1 && p.weekday <= 6;
  if (weekday && minutes >= 9 * 60 && minutes < 19 * 60 + 30) return { open: true };
  let opens = nextLocalTime(now, timezone, 9);
  while (localParts(opens, timezone).weekday === 0)
    opens = nextLocalTime(new Date(opens.getTime() + HOUR_MS), timezone, 9);
  return { open: false, opens };
}

export type Decision =
  | { send: true }
  | { send: false; skip: true; reason: string }
  | { send: false; skip: false; reason: 'outside_window'; until: Date };

export interface TouchFacts {
  key: TouchKey;
  dueAt: Date;
}

/**
 * The only place skip and stop rules live. Order matters: a stopped or
 * suppressed lead is never contacted, whatever else is true.
 */
export function shouldSend(
  lead: LeadFacts,
  touch: TouchFacts,
  signals: Signals,
  now: Date,
  options: { smsEnabled: boolean } = { smsEnabled: false },
): Decision {
  const skip = (reason: string): Decision => ({ send: false, skip: true, reason });
  if (lead.status === 'stopped') return skip(`stopped:${lead.stopReason ?? 'manual'}`);
  const channel = channelOf(touch.key);
  if (channel === 'email' && lead.emailSuppressed) return skip('suppressed');
  if (channel === 'sms') {
    if (!options.smsEnabled) return skip('sms_off');
    if (!lead.phone || !lead.smsConsentAt) return skip('no_consent');
    if (lead.phoneSuppressed) return skip('suppressed');
  }
  if (now.getTime() - touch.dueAt.getTime() > STALE_AFTER_MS) return skip('stale');

  const steps = stepState(signals);
  if (steps.paid) return skip('paid');
  switch (touch.key) {
    case 'V1-E2':
      if (steps.confirmed) return skip('confirmed');
      break;
    case 'V1-E3':
      if (!steps.confirmed) return skip('not_confirmed');
      if (steps.trialStarted) return skip('trial_started');
      break;
    case 'V1-E4':
      if (steps.ended || !steps.trialRunning) return skip('trial_not_running');
      if (steps.firstVisitor) return skip('first_visitor');
      break;
    case 'V1-E5':
      if (steps.ended || !steps.trialRunning) return skip('trial_not_running');
      break;
    case 'V1-E1':
    case 'V1-SMS1':
      break;
  }

  const window = sendWindow(lead.timezone, touch.key, now);
  if (!window.open) {
    // Held to the window, but never past the stale limit.
    if (window.opens.getTime() - touch.dueAt.getTime() > STALE_AFTER_MS) return skip('stale');
    return { send: false, skip: false, reason: 'outside_window', until: window.opens };
  }
  return { send: true };
}

/** A touch that should exist, with when it is due. */
export interface PlannedTouch {
  key: TouchKey;
  dueAt: Date;
  /** Scheduled already too late to send: recorded as skipped. */
  tooLate?: boolean;
}

/**
 * The follow-up emails a lead should have by now, given what has happened.
 * Inserting the same plan twice changes nothing (one touch per key), so this
 * runs on every refresh.
 */
export function planTouches(lead: LeadFacts, signals: Signals, now: Date): PlannedTouch[] {
  const tz = lead.timezone;
  const plan: PlannedTouch[] = [
    { key: 'V1-E2', dueAt: nextLocalTime(new Date(lead.createdAt.getTime() + DAY_MS), tz, 9) },
  ];
  if (signals.confirmedAt)
    plan.push({
      key: 'V1-E3',
      dueAt: nextLocalTime(new Date(signals.confirmedAt.getTime() + DAY_MS), tz, 9),
    });
  if (signals.trialStartedAt)
    plan.push({
      key: 'V1-E4',
      dueAt: nextLocalTime(new Date(signals.trialStartedAt.getTime() + 2 * DAY_MS), tz, 9),
    });
  if (signals.trialEnd) {
    const dueAt = onLocalDate(new Date(signals.trialEnd.getTime() - 3 * DAY_MS), tz, 9);
    plan.push({ key: 'V1-E5', dueAt, tooLate: dueAt.getTime() < now.getTime() });
  }
  return plan;
}
