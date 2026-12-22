// Made-up people at the made-up Sample Foods Plant. A fresh copy on each load:
// nothing is kept anywhere, so a reload puts every sample back. Like the real
// log (decision 0021), nothing here holds a screening answer.

export type PersonType = 'visitor' | 'contractor' | 'driver';
/** A certificate of insurance, as the log shows it: on file, expired, missing. */
export type Certificate = 'current' | 'expired' | 'missing' | null;

export interface Person {
  id: string;
  name: string;
  type: PersonType;
  company: string;
  host: string | null;
  email: string;
  certificate: Certificate;
  /** Minutes ago they signed in. */
  ago: number;
}

/** Who is on site when the sample opens. */
export const SAMPLE_PEOPLE: readonly Person[] = [
  {
    id: 'p1',
    name: 'Alex Morgan',
    type: 'visitor',
    company: 'Northside Packaging',
    host: 'Jordan Lee',
    email: 'alex.morgan@example.invalid',
    certificate: null,
    ago: 25,
  },
  {
    id: 'p2',
    name: 'Priya Shah',
    type: 'contractor',
    company: 'Valley Electric',
    host: null,
    email: 'priya.shah@example.invalid',
    certificate: 'missing',
    ago: 70,
  },
  {
    id: 'p3',
    name: 'Luis Ortega',
    type: 'driver',
    company: 'Sample Freight Co.',
    host: null,
    email: 'luis.ortega@example.invalid',
    certificate: null,
    ago: 12,
  },
  {
    id: 'p4',
    name: 'Dana Kim',
    type: 'visitor',
    company: 'Example Labs',
    host: 'Jordan Lee',
    email: 'dana.kim@example.invalid',
    certificate: null,
    ago: 140,
  },
  {
    id: 'p5',
    name: 'Chris Walker',
    type: 'contractor',
    company: 'Summit Refrigeration',
    host: null,
    email: 'chris.walker@example.invalid',
    certificate: 'current',
    ago: 95,
  },
];

/** How an earlier visit ended. */
export type Ended = { by: 'self' } | { by: 'host'; name: string } | { by: 'auto' };

export interface PastVisit extends Omit<Person, 'ago'> {
  /** Days ago, and the hour and minute they signed in and out. */
  daysAgo: number;
  in: readonly [number, number];
  out: readonly [number, number];
  ended: Ended;
}

/** Earlier visits in the log, all signed out. */
export const SAMPLE_PAST: readonly PastVisit[] = [
  {
    id: 'v1',
    name: 'Morgan Patel',
    type: 'visitor',
    company: 'Bright Path Audits',
    host: 'Jordan Lee',
    email: 'morgan.patel@example.invalid',
    certificate: null,
    daysAgo: 1,
    in: [9, 10],
    out: [11, 45],
    ended: { by: 'self' },
  },
  {
    id: 'v2',
    name: 'Taylor Brooks',
    type: 'contractor',
    company: 'Ridge Pest Control',
    host: null,
    email: 'taylor.brooks@example.invalid',
    certificate: 'expired',
    daysAgo: 2,
    in: [7, 30],
    out: [10, 5],
    ended: { by: 'host', name: 'Jordan Lee' },
  },
  {
    id: 'v3',
    name: 'Jamie Fox',
    type: 'driver',
    company: 'Example Logistics',
    host: null,
    email: 'jamie.fox@example.invalid',
    certificate: null,
    daysAgo: 3,
    in: [14, 20],
    out: [23, 59],
    ended: { by: 'auto' },
  },
  {
    id: 'v4',
    name: 'Casey Nguyen',
    type: 'visitor',
    company: 'Example Quality Partners',
    host: 'Jordan Lee',
    email: 'casey.nguyen@example.invalid',
    certificate: null,
    daysAgo: 9,
    in: [10, 0],
    out: [12, 30],
    ended: { by: 'self' },
  },
];

/** A refused sign-in: a name, a type and a time, never why (decision 0021). */
export interface Refusal {
  id: string;
  name: string;
  type: PersonType;
  daysAgo: number;
  at: readonly [number, number];
}

export const SAMPLE_REFUSED: readonly Refusal[] = [
  { id: 'r1', name: 'Riley Chen', type: 'visitor', daysAgo: 4, at: [8, 15] },
];

export interface Invite {
  id: string;
  name: string;
  email: string;
  /** The visitor type's key in the demo's configuration. */
  typeKey: string;
  /** YYYY-MM-DD. */
  day: string;
  status: 'sent' | 'ready' | 'canceled';
}

/** Today plus some days, at a given time, on this device. */
export function daysFrom(base: number, days: number, [h, m]: readonly [number, number]) {
  const at = new Date(base);
  at.setDate(at.getDate() + days);
  at.setHours(h, m, 0, 0);
  return at;
}
