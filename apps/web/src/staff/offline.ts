// What the staff app keeps on this phone so a roll call can start with no
// signal (decision 0071). All of it is in localStorage, under keys that name the
// signed-in staff member, and all of it is removed at sign-out:
//
// - entrisa:session:<user>   who is signed in, so the app opens with no signal;
// - entrisa:on-site:<user>   the last "On site now" list: names, type, company, and when;
// - entrisa:roll-call:<user> a roll call started with no signal, until the server has it.
//
// Taps not yet sent stay where they always were (rollcall:<id>, decision 0018):
// visit ids and true/false, no names.
import type { RollCall, RollCallPerson, SessionInfo, VisitSummary } from '@app/shared';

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
