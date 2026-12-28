// A kiosk tablet with no signal (decision 0090), and a visitor's own phone
// after its first scan (decision 0094): fetched only once the form has loaded,
// never in a visitor's first download. It
// - keeps the sign-in form this tablet last loaded, so the tablet opens and
//   signs people in with none;
// - registers /entry-sw.js, which keeps the page and its files (never an API
//   answer), so the tablet's page reloads with none;
// - keeps finished sign-ins (kiosk-queue.ts) and sends them, in order, when
//   the signal is back;
// - shows, on the tablet, how many are waiting, and tells staff once one has
//   waited more than a day.
import type {
  EntryConfig,
  EntryVisitorType,
  LocalizedText,
  OfflineBatchResponse,
  PreviewSignInRequest,
} from '@app/shared';
import { isScreeningQuestion, OFFLINE_ALERT_HOURS, stoppedBy } from '@app/shared/rules';
import { useEffect, useState, useSyncExternalStore, type RefObject } from 'react';
import type { GivenDocument } from './DocumentStep.tsx';
import { loadCatalog, useI18n } from '../i18n/i18n.tsx';
import { Button, Screen } from '../ui/ui.tsx';
import { useKioskI18n } from '../i18n/kiosk.tsx';
import { KIOSK_CONFIG } from './kiosk-keys.ts';
import {
  expireOld,
  flush,
  forget,
  keep,
  kept,
  postWatched,
  signalBack,
  signalHandled,
  subscribe,
  type KeptSignIn,
  type Send,
} from './kiosk-queue.ts';
import { askToKeep, keepSending, newPassToken, sendWaiting } from './phone-offline.ts';
import { PhoneStatus } from './PhoneOffline.tsx';

export type { KeptSignIn };
// For the check-in page's own requests a visitor waits on (decision 0124):
// it is in the first download, so it reaches the bound (bounded.ts) only here.
export { bounded } from '../bounded.ts';

/** How often a tablet with sign-ins waiting tries again. */
const RETRY_MS = 15_000;

export function keepConfig(token: string, config: EntryConfig) {
  try {
    localStorage.setItem(KIOSK_CONFIG + token, JSON.stringify(config));
  } catch {
    // Not kept: with no signal the tablet shows the paper-sheet screen (decision 0072).
  }
}

export function keptConfig(token: string): EntryConfig | null {
  try {
    const text = localStorage.getItem(KIOSK_CONFIG + token);
    const config = text ? (JSON.parse(text) as EntryConfig) : null;
    // A kiosk's, or a visitor's own phone's (decision 0094); never the demo's.
    return config && !config.site.demo ? config : null;
  } catch {
    return null;
  }
}

// Whether the last word from the server was none at all.
let offline = typeof navigator !== 'undefined' && !navigator.onLine;
const offlineListeners = new Set<() => void>();
function setOffline(value: boolean) {
  if (offline === value) return;
  offline = value;
  for (const l of offlineListeners) l();
}
/** With no signal (as far as this tablet knows), a sign-in is kept, not sent. */
export const isOffline = () => offline || !navigator.onLine;
export const markOffline = () => {
  setOffline(true);
};
export const markOnline = () => {
  setOffline(false);
};

const sender =
  (token: string): Send =>
  (signIns, watch) =>
    postWatched<OfflineBatchResponse>(
      `/api/entry/${encodeURIComponent(token)}/offline-visits`,
      { signIns },
      watch,
    );

/**
 * Deletes what is past the device's 7 days, whatever its state (refused ones
 * too), then sends what is waiting. Runs when the page opens, when the signal
 * comes back, after each new sign-in, and every 15 seconds. On a phone, its
 * sign-outs too, and it says what it deleted unsent (decision 0094).
 */
export async function sendNow(token: string, phone = false): Promise<void> {
  if (phone) {
    const result = await sendWaiting(token);
    if (result !== 'idle') setOffline(result === 'later');
    return;
  }
  await expireOld(token);
  if (!kept(token).some((k) => !k.refused)) return;
  setOffline((await flush(token, sender(token))) === 'later');
}

/**
 * A new sign-in's id, made before it is sent (decision 0090), and on a
 * visitor's own phone its pass too (decision 0094), so the phone can show the
 * pass and sign out with it whether the sign-in is sent now or later.
 */
export const newIds = (phone: boolean): { clientId: string; passToken?: string } => ({
  clientId: crypto.randomUUID(),
  ...(phone ? { passToken: newPassToken() } : {}),
});

export async function keepSignIn(
  token: string,
  signIn: KeptSignIn,
  files: Parameters<typeof keep>[2],
): Promise<void> {
  await keep(token, signIn, files);
  // The phone asks the browser not to clear what it keeps (Safari may, after 7 days unused).
  if (signIn.request.passToken) askToKeep();
  void sendNow(token, signIn.request.passToken !== undefined);
}

/** A sign-in on its way, as it would be kept if no answer comes. */
export interface KeptRequest {
  clientId: string;
  /** A visitor's own phone's pass (decision 0094). */
  passToken?: string | undefined;
  request: PreviewSignInRequest;
  given: Record<string, GivenDocument>;
  /** The site's safety video, played to the end here before the signal dropped. */
  videoWatched: string | null;
  /**
   * At the questions screen (decision 0091): keep it only if screening
   * stops it; a pass goes on to the rest of the sign-in, kept nothing yet.
   */
  stopsOnly?: boolean;
}

/** Thrown in place of an answer when the tablet stops waiting and keeps the sign-in. */
export const KEEP = new Error('Kept on the tablet');

/**
 * Waits for a sign-in's answer until the page calls `stopWaiting` (its 8
 * seconds, decision 0072), then throws KEEP. An answer that comes after
 * that means the server has it: the kept copy goes.
 */
export function answerOrKeep<T>(
  token: string,
  sent: Promise<T>,
  clientId: string,
  stopWaiting: RefObject<(() => void) | null>,
): Promise<T> {
  let stopped = false;
  const waiting = new Promise<never>((_, reject) => {
    stopWaiting.current = () => {
      stopped = true;
      reject(KEEP);
    };
  });
  sent.then(
    () => {
      if (stopped) void forget(token, clientId);
    },
    () => undefined,
  );
  return Promise.race([sent, waiting]).finally(() => {
    stopWaiting.current = null;
  });
}

/**
 * Keeps a finished sign-in on the tablet. Screening is decided here, from the
 * questions the tablet loaded: only "passed" or "stopped" is kept, never an
 * answer (decision 0021), and a stopped one keeps no signature or file.
 * Returns the site's stop message, or null when screening was passed.
 */
export async function keepFrom(
  token: string,
  vt: EntryVisitorType,
  { clientId, passToken, request, given, videoWatched, stopsOnly = false }: KeptRequest,
): Promise<LocalizedText | null> {
  const stop = stoppedBy(vt.questions, request.answers);
  if (!stop && stopsOnly) return null;
  const screening = new Set(vt.questions.filter(isScreeningQuestion).map((q) => q.key));
  const files = stop
    ? []
    : vt.documents.flatMap((kind) => {
        const d = given[kind];
        return d && 'data' in d ? [{ kind, expiresOn: d.expiresOn, data: d.data }] : [];
      });
  // Files that reached the bucket while there was signal: their upload id is
  // enough, and the server attaches the file it already holds.
  const inBucket = stop
    ? []
    : vt.documents.flatMap((kind) => {
        const d = given[kind];
        return d && 'uploadId' in d ? [{ kind, uploadId: d.uploadId }] : [];
      });
  await keepSignIn(
    token,
    {
      request: {
        clientId,
        ...(passToken ? { passToken } : {}),
        recordedAt: new Date().toISOString(),
        visitorTypeId: request.visitorTypeId,
        language: request.language,
        person: request.person,
        ...(request.hostId ? { hostId: request.hostId } : { hostName: request.hostName }),
        screening: stop ? 'stopped' : 'passed',
        answers: stop
          ? {}
          : Object.fromEntries(
              Object.entries(request.answers).filter(([key]) => !screening.has(key)),
            ),
        signatures: stop ? [] : request.signatures,
        ...(videoWatched && !stop ? { safetyVideoWatched: videoWatched } : {}),
      },
      files: [...files.map(({ kind, expiresOn }) => ({ kind, expiresOn })), ...inBucket],
      typeName: vt.name,
    },
    files.map(({ kind, data }) => ({ kind, data })),
  );
  if (!stop) return null;
  return stop.type === 'yes_no' && stop.blockedMessage
    ? stop.blockedMessage
    : // A screening question always has its message (content.ts); this is never shown.
      {
        en: 'Please contact site staff before entering.',
        es: 'Comuníquese con el personal del sitio antes de entrar.',
      };
}

/**
 * Starts the tablet's offline work for this link. Returns a stop function.
 * Everything the tablet needs with no signal is fetched now, while it has one.
 */
export function startKiosk(token: string, phone = false): () => void {
  // A visitor's own phone keeps its battery: the quick retry only while
  // something waits, else the 15-minute cleanup (decision 0094).
  const stopPhone = phone ? keepSending(token, () => sendNow(token, true)) : null;
  if (!phone) void sendNow(token);
  const timer = phone ? undefined : setInterval(() => void sendNow(token), RETRY_MS);
  // A send still on its way from before is given up first (decision 0120).
  const online = () => {
    const signal = signalBack();
    void sendNow(token).finally(() => {
      signalHandled(signal);
    });
  };
  if (!phone) window.addEventListener('online', online);
  // A visitor may switch to Spanish with no signal. A phone's visitor already
  // has the language they use (an English one never downloads Spanish).
  if (!phone) void loadCatalog('es').catch(() => undefined);
  // The code that sends a photo to the bucket, so choosing one never needs the network.
  void import('../ui/upload-engine.ts').catch(() => undefined);
  if (import.meta.env.PROD && 'serviceWorker' in navigator)
    navigator.serviceWorker
      .register('/entry-sw.js', { scope: '/e/' })
      .then(() => navigator.serviceWorker.ready)
      // A phone fetches every screen of a second visit and a sign-out now,
      // while it has signal (decision 0094): the worker keeps what was fetched.
      .then((registration) => (phone ? fetchScreens().then(() => registration) : registration))
      .then((registration) => {
        // The files this page loaded before the worker was there to see them.
        const keepFiles = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .filter((name) => name.startsWith(location.origin))
          .filter((name) => /^\/(assets|brand)\//.test(new URL(name).pathname));
        registration.active?.postMessage({ keep: keepFiles });
      })
      .catch(() => undefined);
  return () => {
    stopPhone?.();
    clearInterval(timer);
    window.removeEventListener('online', online);
  };
}

/** The screens of a visitor's second visit and sign-out, each its own file. */
const fetchScreens = () =>
  Promise.all([
    import('./WelcomeBack.tsx'),
    import('./DocumentStep.tsx'),
    import('./PassPage.tsx'),
    import('./AgreementStep.tsx'),
  ]).then(
    () => undefined,
    () => undefined,
  );

function useKept(token: string): KeptSignIn[] {
  const [list, setList] = useState(() => kept(token));
  useEffect(
    () =>
      subscribe(() => {
        setList(kept(token));
      }),
    [token],
  );
  return list;
}

const subscribeOffline = (listener: () => void) => {
  offlineListeners.add(listener);
  return () => offlineListeners.delete(listener);
};

/**
 * On the tablet, above every screen while anything is waiting: how many, and
 * once one has waited more than a day, a line for staff. Never a name.
 */
export function QueueStatus({ token, phone }: { token: string; phone: boolean }) {
  return phone ? <PhoneStatus token={token} /> : <TabletStatus token={token} />;
}

function TabletStatus({ token }: { token: string }) {
  const t = useKioskI18n();
  const list = useKept(token);
  useSyncExternalStore(subscribeOffline, isOffline);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => {
      setNow(Date.now());
    }, 60_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  if (!list.length) return null;
  const late = list.filter(
    (k) => now - Date.parse(k.request.recordedAt) > OFFLINE_ALERT_HOURS * 3_600_000,
  ).length;
  const n = list.length;
  return late ? (
    <p
      role="alert"
      data-testid="kiosk-queue"
      className="border-b border-danger/40 bg-danger/5 px-5 py-2 text-center text-sm font-semibold text-ink"
    >
      {t(late === 1 ? 'kiosk.queue.late.one' : 'kiosk.queue.late.other', { n: late })}
    </p>
  ) : (
    <p
      role="status"
      data-testid="kiosk-queue"
      className="border-b border-notice-line bg-notice px-5 py-2 text-center text-sm text-ink"
    >
      {t(n === 1 ? 'kiosk.queue.one' : 'kiosk.queue.other', { n })}
    </p>
  );
}

/** How long this screen stays before the tablet resets on its own, as the done screen. */
const RESET_MS = 10_000;

/**
 * The end of a sign-in kept with no signal at a site with a safety video that
 * could not play (decision 0090, Lowry's words): see the front desk. No name
 * on it, as on the tablet's other screens left for the next person.
 */
export function VideoMissed({
  eyebrow,
  logo,
  onDone,
}: {
  eyebrow: string;
  logo: { src: string; alt: string } | undefined;
  onDone: () => void;
}) {
  const t = useKioskI18n();
  const { t: base } = useI18n();
  useEffect(() => {
    const timer = setTimeout(onDone, RESET_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [onDone]);
  return (
    <Screen
      eyebrow={eyebrow}
      logo={logo}
      title={t('kiosk.video.title')}
      footer={<Button onClick={onDone}>{base('kiosk.done.button')}</Button>}
    >
      <p className="text-lg">{t('kiosk.video.body')}</p>
    </Screen>
  );
}

/** On the done screen of a sign-in kept on the tablet. */
export function SavedNote() {
  const t = useKioskI18n();
  return <p className="text-lg">{t('kiosk.saved.body')}</p>;
}
