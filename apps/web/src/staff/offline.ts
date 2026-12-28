// What the staff app keeps on this phone so a roll call can start with no
// signal (decision 0071). All of it is in localStorage, under keys that name the
// signed-in staff member, and all of it is removed at sign-out (when a session
// just ends, a roll call not yet sent stays for the next sign-in: decision 0122):
//
// - entrisa:session:<user>   who is signed in, so the app opens with no signal;
// - entrisa:on-site:<user>   the last "On site now" list: names, type, company, and when;
// - entrisa:roll-call:<user> a roll call started with no signal, until the server has it.
//
// Taps not yet sent stay where they always were (rollcall:<id>, decision 0018):
// visit ids and true/false, no names.
import type {
  LocalizedText,
  RollCall,
  RollCallPerson,
  SessionInfo,
  VisitSummary,
} from '@app/shared';
import { KIOSK_QUEUE } from '../entry/kiosk-keys.ts';
import type { KeptSignIn, Refusal } from '../entry/kiosk-queue.ts';

const PREFIX = 'entrisa:';
const key = (kind: 'session' | 'on-site' | 'roll-call', userId: string) =>
  `${PREFIX}${kind}:${userId}`;
// The one signed-in user, whose session opens the app with no signal.
const CURRENT = `${PREFIX}current`;

/** The last "On site now" list this phone loaded. */
export interface SavedList {
  asOf: string;
  people: RollCallPerson[];
}

/** A roll call started with no signal: the phone made its id and start time. */
export interface LocalRollCall {
  id: string;
  startedAt: string;
  startedBy: string;
  /** When the saved list it was started from was loaded. */
  asOf: string;
  people: RollCallPerson[];
}

// Storage can be missing or full (a private window); the app works without it.
function read(k: string): unknown {
  try {
    const text = localStorage.getItem(k);
    return text ? (JSON.parse(text) as unknown) : null;
  } catch {
    return null;
  }
}
function write(k: string, value: unknown) {
  try {
    localStorage.setItem(k, JSON.stringify(value));
  } catch {
    // Not kept: with no signal, the roll call says there is no saved list.
  }
}
function remove(k: string) {
  try {
    localStorage.removeItem(k);
  } catch {
    // Nothing to remove.
  }
}
function keys(): string[] {
  try {
    return Object.keys(localStorage);
  } catch {
    return [];
  }
}

/**
 * Keeps who is signed in, and forgets anything another staff member left on
 * this phone (a session that ended without signing out).
 */
export function rememberSession(session: SessionInfo) {
  const id = session.user.id;
  for (const k of keys()) {
    const owner = /^entrisa:(?:session|on-site|roll-call):(.+)$/.exec(k)?.[1];
    if (owner && owner !== id) forget(owner);
  }
  write(key('session', id), session);
  write(CURRENT, id);
}

/** The session this phone last had, to open the app with no signal. */
export function savedSession(): SessionInfo | null {
  const id = read(CURRENT) as string | null;
  return id ? (read(key('session', id)) as SessionInfo | null) : null;
}

export function saveOnSite(userId: string, visits: VisitSummary[], asOf: Date) {
  const list: SavedList = {
    asOf: asOf.toISOString(),
    // What a roll call needs, nothing more (no host, documents or times).
    people: visits.map((v) => ({
      visitId: v.id,
      visitorName: v.visitorName,
      company: v.company,
      visitorTypeName: v.visitorTypeName,
      accountedAt: null,
      accountedBy: null,
    })),
  };
  write(key('on-site', userId), list);
}

export const savedOnSite = (userId: string) => read(key('on-site', userId)) as SavedList | null;

export const localRollCall = (userId: string) =>
  read(key('roll-call', userId)) as LocalRollCall | null;
export const keepLocalRollCall = (userId: string, call: LocalRollCall) => {
  write(key('roll-call', userId), call);
};
export const dropLocalRollCall = (userId: string) => {
  remove(key('roll-call', userId));
};

/** A roll call as the screen shows it, from one that is on this phone only. */
export const asRollCall = (local: LocalRollCall): RollCall => ({
  id: local.id,
  startedAt: local.startedAt,
  startedBy: local.startedBy,
  finishedAt: null,
  finishedBy: null,
  // In name order, near enough to the server's: its own list replaces this one.
  people: [...local.people].sort((a, b) => a.visitorName.localeCompare(b.visitorName)),
});

/** Everything this staff member kept on the phone: at sign-out, or when someone else signs in. */
export function forget(userId: string) {
  const local = localRollCall(userId);
  if (local) remove(`rollcall:${local.id}`);
  for (const kind of ['session', 'on-site', 'roll-call'] as const) remove(key(kind, userId));
  if (read(CURRENT) === userId) remove(CURRENT);
}

/**
 * The session ended on its own (not a sign-out): all of it goes but a roll
 * call started with no signal and not yet sent, with its taps (decision
 * 0122). Evacuation taps are not lost to an expired sign-in: the same person
 * signing in again on this phone sends them. Anyone else signing in here
 * removes them (rememberSession), and so does signing out.
 */
export function sessionEnded(userId: string) {
  // CURRENT stays: who the taps are for, so their next sign-in opens Roll call
  // (unsentRollCallFor). With no saved session it opens nothing by itself.
  for (const kind of ['session', 'on-site'] as const) remove(key(kind, userId));
}

/**
 * Whether this phone holds a roll call, or taps, not yet sent for this person:
 * a roll call they started with no signal, or taps on a shared roll call made
 * while they were the one signed in here. Their sign-in then opens Roll call,
 * which sends them at once (decision 0122). Anyone else's sign-in does not.
 */
export function unsentRollCallFor(userId: string): boolean {
  if (localRollCall(userId)) return true;
  return read(CURRENT) === userId && keys().some((k) => k.startsWith('rollcall:'));
}

/** Someone signed in on this device's kiosk with no signal, not yet on the server (decision 0090). */
export interface UnsentPerson {
  clientId: string;
  visitorName: string;
  company: string | null;
  visitorTypeName: LocalizedText;
  /** This device's clock when they finished. */
  recordedAt: string;
  /**
   * Refused for good: never sent, so never "sent when the signal is back"
   * (decision 0124). Absent: still kept, and sent again.
   */
  refused?: Refusal;
}

/**
 * The kiosk sign-ins kept on this device and not on the server: the tablet's
 * own On site now shows them, those still to be sent apart from those refused
 * for good (decision 0124), and its roll call warns about all of them (the
 * tablet let each one in). Never a screening answer: the queue has none.
 */
export function unsentOnThisDevice(): UnsentPerson[] {
  return keys()
    .filter((k) => k.startsWith(KIOSK_QUEUE))
    .flatMap((k) => (read(k) as KeptSignIn[] | null) ?? [])
    .filter((s) => s.request.screening === 'passed')
    .map((s) => ({
      clientId: s.request.clientId,
      visitorName: `${s.request.person.firstName} ${s.request.person.lastName}`.trim(),
      company: s.request.person.company?.trim() || null,
      visitorTypeName: s.typeName,
      recordedAt: s.request.recordedAt,
      ...(s.refused ? { refused: s.refused } : {}),
    }))
    .sort((a, b) => a.recordedAt.localeCompare(b.recordedAt));
}
