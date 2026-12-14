// Which times a booking page offers (decision 0047). Pure, so it can be tested
// on its own: every 30 minutes from today in the site's time zone, for two
// weeks, nearest first. A start is offered when the whole appointment fits in
// that weekday's hours, it is at least the minimum notice away, and, for a
// delivery or pickup, a dock door is free for all of it.
import type { BookingKind, WeekHours } from '@app/shared';

export const STEP_MINUTES = 30;
export const HORIZON_DAYS = 14;

/** A booking that holds time: requested, booked or arrived. */
export interface Held {
  kind: BookingKind;
  startsAt: Date;
  endsAt: Date;
}

export interface SlotRules {
  timezone: string;
  hours: WeekHours;
  /** This kind's length in minutes (never 0 here: 0 means not offered). */
  minutes: number;
  minNoticeMinutes: number;
  doors: number;
}

/** The site's calendar date and weekday at an instant. */
export function siteDate(timezone: string, at: Date): { date: string; weekday: number } {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(parts.weekday ?? '');
  return { date: `${parts.year ?? ''}-${parts.month ?? ''}-${parts.day ?? ''}`, weekday };
}

/** The zone's offset from UTC at an instant, in minutes (Denver in winter: -420). */
function offsetMinutes(timezone: string, at: Date): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-US', {
      timeZone: timezone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
  );
  return Math.round((asUtc - at.getTime()) / 60_000);
}

/**
 * The instant a local wall-clock time names in the zone, or null for a time the
 * clocks skip (the spring-forward hour). Correct across both DST changes.
 */
export function zonedInstant(timezone: string, date: string, time: string): Date | null {
  const [y, m, d] = date.split('-').map(Number);
  const [hh, mm] = time.split(':').map(Number);
  const wall = Date.UTC(y ?? 0, (m ?? 1) - 1, d ?? 1, hh ?? 0, mm ?? 0);
  // Two passes settle the offset on either side of a change.
  let at = new Date(wall - offsetMinutes(timezone, new Date(wall)) * 60_000);
  at = new Date(wall - offsetMinutes(timezone, at) * 60_000);
  const back = new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(at);
  return back.replace(',', '') === `${date} ${time}` ? at : null;
}

const addDays = (date: string, days: number): string => {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y ?? 0, (m ?? 1) - 1, (d ?? 1) + days)).toISOString().slice(0, 10);
};
const toMinutes = (time: string) => {
  const [h, m] = time.split(':').map(Number);
  return (h ?? 0) * 60 + (m ?? 0);
};
const clock = (minutes: number) =>
  `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;

/** Bookings of this kind that need a door: deliveries and pickups share them. */
export const usesDoor = (kind: BookingKind) => kind !== 'visit';

/**
 * Whether a door is free for all of [start, end): at no instant in it are as
 * many door bookings present as there are doors. The count only rises when a
 * booking starts, so it is enough to count at the window's start and at each
 * held start inside the window; staggered bookings that never overlap each
 * other leave room for one more.
 */
export function hasCapacity(
  kind: BookingKind,
  start: Date,
  end: Date,
  held: readonly Held[],
  doors: number,
): boolean {
  if (!usesDoor(kind)) return true;
  const overlapping = held.filter((h) => usesDoor(h.kind) && h.startsAt < end && h.endsAt > start);
  const instants = [start, ...overlapping.map((h) => h.startsAt).filter((t) => t > start)];
  const most = Math.max(
    ...instants.map((t) => overlapping.filter((h) => h.startsAt <= t && h.endsAt > t).length),
  );
  return most < doors;
}

/**
 * Why a start time is not offered, or null when it is. The three reasons are
 * told apart because a visitor is told which (decision 0047): the time has
 * begun; it no longer fits the site's rules (notice, hours, days ahead, the
 * half-hour grid); or every door is held by other bookings.
 */
export type Refusal = 'started' | 'unavailable' | 'taken';

export function refusal(
  kind: BookingKind,
  start: Date,
  rules: SlotRules,
  held: readonly Held[],
  now: Date,
): Refusal | null {
  if (start.getTime() <= now.getTime()) return 'started';
  if (start.getTime() < now.getTime() + rules.minNoticeMinutes * 60_000) return 'unavailable';
  const { date, weekday } = siteDate(rules.timezone, start);
  // Within the days offered: not on or after today + HORIZON_DAYS, site time.
  if (date >= addDays(siteDate(rules.timezone, now).date, HORIZON_DAYS)) return 'unavailable';
  const hours = rules.hours[weekday];
  if (!hours) return 'unavailable';
  const open = zonedInstant(rules.timezone, date, hours.open);
  const close = zonedInstant(rules.timezone, date, hours.close);
  if (!open || !close) return 'unavailable';
  const end = new Date(start.getTime() + rules.minutes * 60_000);
  if (start < open || end > close) return 'unavailable';
  // On the half-hour grid from opening, as offered.
  if ((start.getTime() - open.getTime()) % (STEP_MINUTES * 60_000) !== 0) return 'unavailable';
  return hasCapacity(kind, start, end, held, rules.doors) ? null : 'taken';
}

/** Whether a start time fits the site's rules: hours, close, notice and a door. */
export function isOffered(
  kind: BookingKind,
  start: Date,
  rules: SlotRules,
  held: readonly Held[],
  now: Date,
): boolean {
  return refusal(kind, start, rules, held, now) === null;
}

/** Days with at least one open time, nearest first, starting today in the site's zone. */
export function slotDays(
  kind: BookingKind,
  rules: SlotRules,
  held: readonly Held[],
  now: Date,
): { date: string; slots: { startsAt: string }[] }[] {
  const today = siteDate(rules.timezone, now).date;
  const days = [];
  for (let i = 0; i < HORIZON_DAYS; i++) {
    const date = addDays(today, i);
    const weekday = new Date(`${date}T12:00:00Z`).getUTCDay();
    const hours = rules.hours[weekday];
    if (!hours) continue;
    const slots = [];
    for (
      let m = toMinutes(hours.open);
      m + rules.minutes <= toMinutes(hours.close);
      m += STEP_MINUTES
    ) {
      const start = zonedInstant(rules.timezone, date, clock(m));
      if (start && isOffered(kind, start, rules, held, now))
        slots.push({ startsAt: start.toISOString() });
    }
    if (slots.length) days.push({ date, slots });
  }
  return days;
}
