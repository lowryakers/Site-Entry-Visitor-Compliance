// The pass's color of the day (decision 0081): a guard at the door sees at a
// glance that a pass is from today, because every pass signed in today shares
// one color, and yesterday's had another. The color is never the only cue
// (WCAG 1.4.1): its name is written on it, large.
//
// Worked out from the day the visit was signed in, in the phone's own time
// zone (the phone is at the site), so a pass left open overnight keeps the
// color of its own day, and stands out the next morning. Seven colors in turn,
// so two days in a row never share one. Each is dark enough for white text
// (at least 4.5:1, WCAG 1.4.3).
export const DAY_COLORS = [
  { key: 'blue', background: '#1d4ed8' },
  { key: 'green', background: '#166534' },
  { key: 'purple', background: '#7e22ce' },
  { key: 'red', background: '#b91c1c' },
  { key: 'orange', background: '#c2410c' },
  { key: 'teal', background: '#0f766e' },
  { key: 'brown', background: '#78350f' },
] as const;

export type DayColor = (typeof DAY_COLORS)[number];

/** The calendar day of `at` where the phone is, counted from 1 January 1970. */
function localDayNumber(at: Date): number {
  return Math.floor(Date.UTC(at.getFullYear(), at.getMonth(), at.getDate()) / 86_400_000);
}

/** The color of the day `at` falls on, in the phone's time zone. */
export function dayColor(at: Date): DayColor {
  const n = localDayNumber(at) % DAY_COLORS.length;
  const color = DAY_COLORS[n < 0 ? n + DAY_COLORS.length : n];
  if (!color) throw new Error('no day color');
  return color;
}
