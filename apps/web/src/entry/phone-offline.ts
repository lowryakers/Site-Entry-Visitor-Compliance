// A visitor's own phone with no signal (decision 0094). Never in the first
// download: the check-in page fetches it with the kiosk's offline part, and
// the pass page with its own file.
//
// The phone uses the kiosk's queue (kiosk-queue.ts) as it is: a sign-in is
// kept with an id and a pass the phone made, never a screening answer, sent
// oldest first and removed as soon as the server has it. What a phone adds:
//
// - entrisa:phone:signouts:<token>: sign-outs tapped with no signal, by pass,
//   with the phone's time. Sent after every kept sign-in, so a sign-out never
//   arrives before its own sign-in. Removed once the server has it.
// - entrisa:phone:unsent:<token>: what was given up unsent (older than 7
//   days, or refused by the site), with its time and why, until the visitor
//   taps OK. A phone never drops anything without saying so on screen.
// - entrisa:phone:pass:<token>: the pass as the site last showed it, so the
//   visitor can show it and sign out with no signal. Once the phone knows the
//   visit signed out (a pass answer, or its own sign-out sent), it is kept
//   with that time and deleted 24 hours after it, as the link itself ends
//   (decision 0130), or 7 days after sign-in, whichever is first; at once on
//   the site's 410 for it.
// - entrisa:phone:passended:<token>: the pass whose copy went at that
//   cutoff, nothing else, so the page says it expired with no signal.
//
// Nothing here is a screening answer (decision 0021).
import type { EntryConfig, OfflineBatchResponse, VisitPass } from '@app/shared';
import { OFFLINE_EXPIRE_DAYS, PASS_LINK_HOURS_AFTER_SIGN_OUT } from '@app/shared/rules';
import { ApiError } from '../api.ts';
import { KIOSK_CONFIG } from './kiosk-keys.ts';
import {
  bounded,
  expireOld,
  flush,
  kept,
  oneAtATime,
  postWatched,
  signalBack,
  signalHandled,
  subscribe as subscribeQueue,
  type KeptSignIn,
  type Send,
} from './kiosk-queue.ts';

const SIGN_OUTS = 'entrisa:phone:signouts:';
const UNSENT = 'entrisa:phone:unsent:';
const PASS = 'entrisa:phone:pass:';
const PASS_ENDED = 'entrisa:phone:passended:';
const DAY_MS = 86_400_000;

export interface KeptSignOut {
  passToken: string;
  /** The phone's clock when the visitor tapped Sign out. */
  recordedAt: string;
}

/** Something the phone gave up on, said on screen until the visitor taps OK. */
export interface Unsent {
  what: 'signIn' | 'signOut';
  recordedAt: string;
  /** Waited longer than the phone keeps it, or the site would not take it. */
  why: 'expired' | 'refused';
}

function read<T>(key: string): T[] {
  try {
    const text = localStorage.getItem(key);
    return text ? (JSON.parse(text) as T[]) : [];
  } catch {
    return [];
  }
}
function write(key: string, list: unknown[]) {
  if (list.length) localStorage.setItem(key, JSON.stringify(list));
  else localStorage.removeItem(key);
  changed();
}

const listeners = new Set<() => void>();
function changed() {
  for (const l of listeners) l();
}
/** Anything waiting or given up on changed: the queue, the sign-outs, or the unsent. */
export function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  const stopQueue = subscribeQueue(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === null || e.key.startsWith('entrisa:phone:')) listener();
  };
  window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    stopQueue();
    window.removeEventListener('storage', onStorage);
  };
}

export const keptSignOuts = (token: string) => read<KeptSignOut>(SIGN_OUTS + token);
export const unsent = (token: string) => read<Unsent>(UNSENT + token);

function giveUp(token: string, item: Unsent) {
  try {
    write(UNSENT + token, [...unsent(token), item]);
  } catch {
    // Storage refused: nothing more this phone can keep.
  }
}

/** The visitor read it: it goes. */
export function dismissUnsent(token: string) {
  try {
    write(UNSENT + token, []);
  } catch {
    // Nothing kept to remove.
  }
}

/** A sign-in kept on this phone, not yet sent, by its pass. */
export const keptSignIn = (token: string, passToken: string): KeptSignIn | undefined =>
  kept(token).find((k) => k.request.passToken === passToken);

/** Keeps a sign-out tapped with no signal. Throws if the phone cannot keep it. */
export function keepSignOut(token: string, passToken: string): KeptSignOut {
  const earlier = keptSignOuts(token).find((s) => s.passToken === passToken);
  if (earlier) return earlier;
  const signOut = { passToken, recordedAt: new Date().toISOString() };
  write(SIGN_OUTS + token, [...keptSignOuts(token), signOut]);
  return signOut;
}

function dropSignOut(token: string, passToken: string) {
  write(
    SIGN_OUTS + token,
    keptSignOuts(token).filter((s) => s.passToken !== passToken),
  );
}

function keptConfig(token: string): EntryConfig | null {
  try {
    return JSON.parse(localStorage.getItem(KIOSK_CONFIG + token) ?? 'null') as EntryConfig | null;
  } catch {
    return null;
  }
}

/**
 * The site asks for its safety video (decision 0089): a sign-in kept with no
 * signal skipped it and is recorded as not watched, as on a kiosk (0090).
 */
export const videoMissed = (token: string, passToken: string) =>
  !!keptConfig(token)?.site.safetyVideo &&
  keptSignIn(token, passToken)?.request.safetyVideoWatched === undefined;

/**
 * The pass of a sign-in kept on this phone, from what the phone kept: the
 * visitor's details and the site's form. Signed in at the phone's time; signed
 * out at the phone's time if a sign-out is kept too.
 */
export function keptPass(token: string, passToken: string): VisitPass | null {
  const k = keptSignIn(token, passToken);
  const config = keptConfig(token);
  if (!k || !config) return null;
  const { person, hostId, hostName } = k.request;
  return {
    visitorName: `${person.firstName} ${person.lastName}`,
    company: person.company?.trim() || null,
    visitorTypeName: k.typeName,
    organizationName: config.site.organizationName,
    locationName: config.site.locationName,
    hostName: (hostId ? config.site.hosts.find((h) => h.id === hostId)?.name : hostName) || null,
    signedInAt: k.request.recordedAt,
    signedOutAt: keptSignOuts(token).find((s) => s.passToken === passToken)?.recordedAt ?? null,
    entrisaLink: config.site.entrisaLink,
  };
}

/** A new sign-in's id and its pass: 24 random bytes, as the server makes one. */
export function newPassToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(24));
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
}

const older = (recordedAt: string) =>
  Date.now() - Date.parse(recordedAt) > OFFLINE_EXPIRE_DAYS * DAY_MS;

/**
 * A kept sign-in the phone gives up: too old by its clock, or by the site's
 * (410 offline_expired), refused or not. Said once on screen; its sign-out,
 * the pass it was shown with and this phone's pointer to that pass go with
 * it, unsaid (the sign-in's line covers the visit).
 */
function signInGone(token: string, k: KeptSignIn) {
  giveUp(token, {
    what: 'signIn',
    recordedAt: k.request.recordedAt,
    why: k.refused ? 'refused' : 'expired',
  });
  const passToken = k.request.passToken;
  if (!passToken) return;
  if (keptSignOuts(token).some((s) => s.passToken === passToken)) dropSignOut(token, passToken);
  dropPassCopyFor(token, passToken);
  try {
    if (localStorage.getItem(`pass:${token}`) === passToken)
      localStorage.removeItem(`pass:${token}`);
  } catch {
    // Nothing kept to read.
  }
}

/**
 * Deletes everything the phone kept for a sign-in or sign-out older than
 * OFFLINE_EXPIRE_DAYS by its clock, whatever its state (waiting or refused):
 * the sign-in and its files, its sign-out, the pass it was shown with, and
 * this phone's pointer to that pass. What stays is only the line saying
 * something from that time was not sent (what, when, why), until OK.
 */
export async function expireOnPhone(token: string): Promise<void> {
  await expireOld(token, (k) => {
    signInGone(token, k);
  });
  const gone = new Set<string>();
  for (const out of keptSignOuts(token))
    if (older(out.recordedAt)) {
      giveUp(token, { what: 'signOut', recordedAt: out.recordedAt, why: 'expired' });
      dropSignOut(token, out.passToken);
      gone.add(out.passToken);
    }
  try {
    const copy = JSON.parse(localStorage.getItem(PASS + token) ?? 'null') as {
      passToken: string;
      pass: VisitPass;
    } | null;
    if (copy && (gone.has(copy.passToken) || older(copy.pass.signedInAt))) {
      gone.add(copy.passToken);
      dropPassCopy(token);
    }
    const held = localStorage.getItem(`pass:${token}`);
    if (held && gone.has(held)) localStorage.removeItem(`pass:${token}`);
  } catch {
    // Nothing kept to read.
  }
}

const sendSignIns =
  (token: string): Send =>
  (signIns, watch) =>
    postWatched<OfflineBatchResponse>(
      `/api/entry/${encodeURIComponent(token)}/offline-visits`,
      { signIns },
      watch,
    );

/**
 * Sends everything this phone keeps for the link, oldest first: sign-ins,
 * then sign-outs. 'later' when it stopped for want of a connection or a
 * working server. Whatever is given up is kept in the unsent list.
 *
 * One run at a time (oneAtATime): focus, pageshow and visibilitychange often
 * come together, and two cleanups at once would each say the same expired
 * sign-in (decision 0128). A call while one runs shares it and asks for one
 * more run straight after, which finds nothing left to say.
 */
export const sendWaiting = oneAtATime(async (token: string): Promise<'sent' | 'later' | 'idle'> => {
  // At 7 days, gone whatever its state, every time this runs (page open, timer, signal back).
  await expireOnPhone(token);
  // A signed-out pass's copy past its link's end (decision 0130), on every run.
  endPassCopy(token);
  // Nothing to send: nothing learned about the signal either.
  if (!waiting(token)) return 'idle';
  // A sign-in the site says is too old (its clock, decision 0094) is said, never dropped silently.
  const signIns = await flush(token, sendSignIns(token), (k) => {
    signInGone(token, k);
  });
  if (signIns === 'later') return 'later';
  return sendSignOuts(token);
});

/** The kept sign-outs, oldest first, once every sign-in is sent. One run at a time. */
const sendSignOuts = oneAtATime(async (token: string): Promise<'sent' | 'later'> => {
  for (const out of keptSignOuts(token)) {
    const signIn = keptSignIn(token, out.passToken);
    // Its sign-in was refused and is still on the phone: that is said, not this.
    if (signIn) {
      if (!signIn.refused) return 'later';
      dropSignOut(token, out.passToken);
      continue;
    }
    if (older(out.recordedAt)) {
      giveUp(token, { what: 'signOut', recordedAt: out.recordedAt, why: 'expired' });
      dropSignOut(token, out.passToken);
      continue;
    }
    let sent: VisitPass | null = null;
    try {
      // Never waited for without end (decision 0120).
      sent = await bounded((watch) =>
        postWatched<VisitPass>(
          `/api/entry/${encodeURIComponent(token)}/passes/${encodeURIComponent(out.passToken)}/offline-sign-out`,
          { recordedAt: out.recordedAt, sentAt: new Date().toISOString() },
          watch,
        ),
      );
    } catch (e) {
      if (
        !(e instanceof ApiError) ||
        e.code === 'network' ||
        e.code === 'internal' ||
        e.code === 'rate_limited'
      )
        return 'later';
      // The site has no such visit, or would not take it: said, then dropped.
      giveUp(token, {
        what: 'signOut',
        recordedAt: out.recordedAt,
        why: e.code === 'offline_expired' ? 'expired' : 'refused',
      });
    }
    dropSignOut(token, out.passToken);
    // Sent: the copy is kept with the site's sign-out time, until its link
    // ends (decision 0130). Given up: the visit has ended for this phone.
    if (sent) refreshPassCopy(token, out.passToken, sent);
    else dropPassCopyFor(token, out.passToken);
  }
  return 'sent';
});

/** Whether anything is waiting to be sent from this phone for the link. */
export const waiting = (token: string) =>
  kept(token).some((k) => !k.refused) || keptSignOuts(token).length > 0;

/** Past its link's end by this phone's clock: signed out more than 24 hours ago (decision 0130). */
const linkEnded = (pass: VisitPass, now = Date.now()) =>
  pass.signedOutAt !== null &&
  now - new Date(pass.signedOutAt).getTime() > PASS_LINK_HOURS_AFTER_SIGN_OUT * 3_600_000;

/**
 * The pass as the site last showed it, kept so it shows with no signal: open,
 * or signed out with the site's time until its link ends (decision 0130).
 */
export function keepPassCopy(token: string, passToken: string, pass: VisitPass) {
  try {
    localStorage.setItem(PASS + token, JSON.stringify({ passToken, pass }));
    endPassCopy(token);
  } catch {
    // Not kept: with no signal the pass cannot be shown.
  }
}
/** As keepPassCopy, only if the copy this phone keeps is of that pass. */
export function refreshPassCopy(token: string, passToken: string, pass: VisitPass) {
  if (keptCopy(token)?.passToken === passToken) keepPassCopy(token, passToken, pass);
}
function keptCopy(token: string): { passToken: string; pass: VisitPass } | null {
  try {
    return JSON.parse(localStorage.getItem(PASS + token) ?? 'null') as {
      passToken: string;
      pass: VisitPass;
    } | null;
  } catch {
    return null;
  }
}
/**
 * The copy of a signed-out pass goes 24 hours after its sign-out (decision
 * 0130), with no signal too, since its time is kept with it; only its pass is
 * remembered, so the page can say it expired. An open pass's copy never goes
 * here, nor anything waiting to be sent.
 */
export function endPassCopy(token: string) {
  const copy = keptCopy(token);
  if (!copy || !linkEnded(copy.pass)) return;
  try {
    localStorage.setItem(PASS_ENDED + token, copy.passToken);
  } catch {
    // Not remembered: with no signal the page says it could not load.
  }
  dropPassCopy(token);
}
export function passCopy(token: string, passToken: string): VisitPass | null {
  endPassCopy(token);
  const copy = keptCopy(token);
  return copy?.passToken === passToken ? copy.pass : null;
}
/** Whether this pass's copy went at its link's end (decision 0130), known with no signal. */
export function passCopyEnded(token: string, passToken: string): boolean {
  endPassCopy(token);
  try {
    return localStorage.getItem(PASS_ENDED + token) === passToken;
  } catch {
    return false;
  }
}
/** The visit of this pass ended (signed out by the visitor, staff or the site): its copy goes. */
export function dropPassCopyFor(token: string, passToken: string) {
  try {
    const copy = JSON.parse(localStorage.getItem(PASS + token) ?? 'null') as {
      passToken: string;
    } | null;
    if (copy?.passToken === passToken) dropPassCopy(token);
  } catch {
    // Nothing kept.
  }
}

export function dropPassCopy(token: string) {
  try {
    localStorage.removeItem(PASS + token);
  } catch {
    // Nothing kept.
  }
}

/** How often a phone tries again while something waits to be sent. */
export const SEND_RETRY_MS = 15_000;
/** How often a phone with nothing waiting runs only the 7-day cleanup (decision 0094). */
export const CLEANUP_MS = 15 * 60_000;

/**
 * While a page is open on a visitor's own phone (decision 0094): runs `run`
 * (the 7-day cleanup, then sending) now, when the browser says it is online,
 * when the page is shown again or focused, and on a timer: every 15 seconds
 * while something waits to be sent, every 15 minutes while nothing does. With
 * nothing waiting the phone does no other work on a timer. The cleanup is in
 * every run, so it never depends on sending.
 */
export function keepSending(
  token: string,
  run: () => Promise<unknown> = () => sendWaiting(token),
): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stopped = false;
  const schedule = () => {
    if (stopped) return;
    clearTimeout(timer);
    timer = setTimeout(tick, waiting(token) ? SEND_RETRY_MS : CLEANUP_MS);
  };
  function tick() {
    void run().finally(schedule);
  }
  const shown = () => {
    if (document.visibilityState === 'visible') tick();
  };
  tick();
  // Something new to send: the quick pace starts now.
  const stopWatching = subscribe(schedule);
  // A send still on its way from before is given up first (decision 0120).
  const online = () => {
    const signal = signalBack();
    void run().finally(() => {
      signalHandled(signal);
      schedule();
    });
  };
  window.addEventListener('online', online);
  window.addEventListener('focus', tick);
  window.addEventListener('pageshow', tick);
  document.addEventListener('visibilitychange', shown);
  return () => {
    stopped = true;
    clearTimeout(timer);
    stopWatching();
    window.removeEventListener('online', online);
    window.removeEventListener('focus', tick);
    window.removeEventListener('pageshow', tick);
    document.removeEventListener('visibilitychange', shown);
  };
}

/**
 * Asks the browser not to clear what this phone keeps (Safari may clear a
 * site's data after 7 days unused). A browser may say no; nothing depends on it.
 */
export function askToKeep() {
  try {
    void navigator.storage.persist().catch(() => false);
  } catch {
    // Not offered by this browser.
  }
}
