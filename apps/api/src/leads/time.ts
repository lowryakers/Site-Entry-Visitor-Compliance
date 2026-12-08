// Local time in a lead's own zone (the IANA zone of the site they signed up),
// with Intl only. Daylight-saving changes are handled by asking Intl what the
// wall clock reads at an instant, never by adding hours.

export interface LocalParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  /** 0 = Sunday … 6 = Saturday. */
  weekday: number;
}

const formatters = new Map<string, Intl.DateTimeFormat>();
const formatterFor = (timeZone: string) => {
  let f = formatters.get(timeZone);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', {
      timeZone,
      hourCycle: 'h23',
      year: 'numeric',
      month: 'numeric',
      day: 'numeric',
      hour: 'numeric',
      minute: 'numeric',
      weekday: 'short',
    });
    formatters.set(timeZone, f);
  }
  return f;
};

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

/** What the wall clock reads in `timeZone` at `at`. */
export function localParts(at: Date, timeZone: string): LocalParts {
  const parts = Object.fromEntries(
    formatterFor(timeZone)
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
    weekday: WEEKDAYS.indexOf(parts.weekday ?? ''),
  };
}

/** The instant the wall clock in `timeZone` reads the given date and time. */
export function zonedTime(
  timeZone: string,
  year: number,
  month: number,
  day: number,
  hour: number,
  minute = 0,
): Date {
  const wanted = Date.UTC(year, month - 1, day, hour, minute);
  // Guess with the offset at the naive instant, then correct once for an
  // offset that changes between the guess and the answer (DST).
  let at = wanted;
  for (let i = 0; i < 2; i++) {
    const p = localParts(new Date(at), timeZone);
    const shown = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute);
    at += wanted - shown;
  }
  return new Date(at);
}

/** The first moment at or after `after` when the local clock reads hour:minute. */
export function nextLocalTime(after: Date, timeZone: string, hour: number, minute = 0): Date {
  const p = localParts(after, timeZone);
  const today = zonedTime(timeZone, p.year, p.month, p.day, hour, minute);
  if (today.getTime() >= after.getTime()) return today;
  const tomorrow = new Date(Date.UTC(p.year, p.month - 1, p.day + 1));
  return zonedTime(
    timeZone,
    tomorrow.getUTCFullYear(),
    tomorrow.getUTCMonth() + 1,
    tomorrow.getUTCDate(),
    hour,
    minute,
  );
}

/** hour:minute on the local calendar date that `at` falls on. */
export function onLocalDate(at: Date, timeZone: string, hour: number, minute = 0): Date {
  const p = localParts(at, timeZone);
  return zonedTime(timeZone, p.year, p.month, p.day, hour, minute);
}

export const DAY_MS = 86_400_000;
export const HOUR_MS = 3_600_000;
