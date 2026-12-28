// Evacuation roll call (decision 0018). Built for a parking lot with one bar of
// signal: every tap shows at once and is kept on the phone until the server
// has it; other wardens' taps arrive every few seconds. With no signal at all,
// it starts from the "On site now" list saved on the phone (decision 0071) and
// is sent, with its taps, when the signal is back.
import type { RollCall, RollCallSummary } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'wouter';
import { ApiError } from '../api.ts';
import { signalBack, signalHandled } from '../bounded.ts';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { formatDateTime, formatTime } from './format.ts';
import {
  asRollCall,
  dropLocalRollCall,
  keepLocalRollCall,
  localRollCall,
  saveOnSite,
  savedOnSite,
  unsentOnThisDevice,
} from './offline.ts';

const SYNC_MS = 4000;
const pendingKey = (id: string) => `rollcall:${id}`;

/** Taps not yet confirmed by the server, by visit: true = accounted for. */
type Pending = Record<string, boolean>;

const readPending = (id: string): Pending => {
  try {
    return JSON.parse(localStorage.getItem(pendingKey(id)) ?? '{}') as Pending;
  } catch {
    return {};
  }
};
const writePending = (id: string, p: Pending) => {
  try {
    if (Object.keys(p).length) localStorage.setItem(pendingKey(id), JSON.stringify(p));
    else localStorage.removeItem(pendingKey(id));
  } catch {
    // Storage unavailable: the tap is still on screen and sent with the next sync.
  }
};
/** This phone's roll call joined another: its unsent taps go with it. */
const movePending = (from: string, to: string) => {
  if (from === to) return;
  writePending(to, { ...readPending(to), ...readPending(from) });
  writePending(from, {});
};

/** Not sent yet because there was no answer (no signal, or the server is down), not a refusal. */
const noAnswer = (e: unknown) =>
  !(e instanceof ApiError) || e.code === 'network' || e.status >= 500;

/**
 * The server refused a start made with no signal, for good (decision 0122):
 * 400, a start time it will not take (ahead of its clock, or more than 12
 * hours ago), or 409, an id already taken. Only these drop the roll call.
 * Anything else keeps it, with its taps, and it is sent again: no answer, a
 * sign-in that ended while there was no signal (401), a rate limit (429), a
 * server error (5xx).
 */
const refused = (e: unknown) =>
  e instanceof ApiError && (e.status === 400 || e.status === 409) && e.code === 'invalid_request';
/** The sign-in ended: nothing is sent until this person signs in again. */
const signedOutError = (e: unknown) => e instanceof ApiError && e.status === 401;

export function RollCallPage({
  userId,
  userName,
  locations = null,
}: {
  userId: string;
  userName: string;
  /**
   * The names of this person's locations when they have some of them (decision
   * 0106): the list shows the people there, and finishing is for someone with
   * every location.
   */
  locations?: string[] | null;
}) {
  const { t, language } = useStaffI18n();
  // Started here with no signal: on screen at once, sent by the next sync.
  const [startedHere] = useState(() => localRollCall(userId));
  // Kiosk sign-ins this tablet kept with no signal (decision 0090); read again each poll.
  const [unsent, setUnsent] = useState(unsentOnThisDevice);
  useEffect(() => {
    const timer = setInterval(() => {
      setUnsent(unsentOnThisDevice());
    }, 5_000);
    return () => {
      clearInterval(timer);
    };
  }, []);
  const [call, setCall] = useState<RollCall | null | undefined>(() =>
    startedHere ? asRollCall(startedHere) : undefined,
  );
  const [history, setHistory] = useState<RollCallSummary[]>([]);
  const [pending, setPending] = useState<Pending>(() =>
    startedHere ? readPending(startedHere.id) : {},
  );
  const [offline, setOffline] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [busy, setBusy] = useState(false);
  // Started with no signal and not on the server yet: when its saved list was loaded.
  const [localAsOf, setLocalAsOf] = useState<string | null>(startedHere?.asOf ?? null);
  // With no signal and no roll call: when the list a start would use was saved.
  const [savedAsOf, setSavedAsOf] = useState<string | null>(null);
  const [notice, setNotice] = useState<'noSaved' | 'notKept' | 'joined' | null>(null);
  // The server answered 401: the taps wait on this phone for a new sign-in (decision 0122).
  const [signedOut, setSignedOut] = useState(false);
  const syncing = useRef<Promise<RollCall> | null>(null);

  const loadHistory = useCallback(() => {
    staffApi.rollCalls().then(setHistory, () => undefined);
  }, []);

  // Sends a roll call started with no signal, then any taps the server has not
  // confirmed, then takes the latest list. Returns the roll call as it now stands.
  const send = useCallback(
    async (current: RollCall): Promise<RollCall> => {
      let id = current.id;
      let latest = current;
      // The server answered with another roll call: this phone's joined it.
      const follow = (next: RollCall) => {
        if (next.id !== id) {
          movePending(id, next.id);
          id = next.id;
          setNotice('joined');
        }
        latest = next;
      };
      try {
        const local = localRollCall(userId);
        if (local?.id === current.id) {
          let sent: RollCall;
          try {
            sent = await staffApi.startRollCall({ id: local.id, startedAt: local.startedAt });
          } catch (e) {
            if (!refused(e)) throw e;
            // Refused (started too long ago, or the phone's clock is far off): it cannot be kept.
            dropLocalRollCall(userId);
            writePending(local.id, {});
            setLocalAsOf(null);
            setNotice('notKept');
            setPending({});
            setCall((prev) => (prev?.id === current.id ? null : prev));
            return current;
          }
          dropLocalRollCall(userId);
          setLocalAsOf(null);
          follow(sent);
        }
        let sentAny = false;
        for (const [visitId, accounted] of Object.entries(readPending(id))) {
          try {
            follow(await staffApi.markRollCall(id, { visitId, accounted }));
            sentAny = true;
          } catch (e) {
            // Not on the server's list (on a saved list, but gone before the
            // start): the tap has nowhere to go, and the server's list replaces this one.
            if (!(e instanceof ApiError && e.status === 404)) throw e;
          }
          // Re-read: a tap made while this was in flight must not be lost. Only
          // the exact tap the server now has is cleared.
          const now = readPending(id);
          writePending(
            id,
            Object.fromEntries(
              Object.entries(now).filter(([k, v]) => !(k === visitId && v === accounted)),
            ),
          );
        }
        if (!sentAny) follow(await staffApi.rollCall(id));
        setOffline(false);
        setSignedOut(false);
      } catch (e) {
        // Finished on another phone: nothing more to send.
        if (e instanceof ApiError && e.status === 409) writePending(id, {});
        else if (signedOutError(e)) setSignedOut(true);
        else setOffline(true);
      }
      setPending(readPending(id));
      setCall((prev) => (prev?.id === current.id || prev?.id === latest.id ? latest : prev));
      return latest;
    },
    [userId],
  );

  // One send at a time: a tap during a send waits for it, then sends again.
  const sync = useCallback(
    async (current: RollCall): Promise<RollCall> => {
      while (syncing.current) await syncing.current.catch(() => undefined);
      const run = send(current);
      syncing.current = run;
      try {
        return await run;
      } finally {
        syncing.current = null;
      }
    },
    [send],
  );

  useEffect(() => {
    if (!startedHere) {
      staffApi.currentRollCall().then(
        (c) => {
          setCall(c);
          if (c) setPending(readPending(c.id));
        },
        () => {
          setCall(null);
          setOffline(true);
          setSavedAsOf(savedOnSite(userId)?.asOf ?? null);
        },
      );
      // While there is signal, the newest list is the one kept for a start without it.
      staffApi.onSite().then(
        (visits) => {
          saveOnSite(userId, visits, new Date());
        },
        () => undefined,
      );
    }
    loadHistory();
  }, [loadHistory, startedHere, userId]);

  useEffect(() => {
    if (!call || call.finishedAt) return;
    const tick = () => void sync(call);
    // The signal is back: a request that left without it is given up now, not
    // waited for, and everything waiting goes again (decision 0122).
    const back = () => {
      const signal = signalBack();
      void sync(call).finally(() => {
        signalHandled(signal);
      });
    };
    const timer = setInterval(tick, SYNC_MS);
    window.addEventListener('online', back);
    // The signal can come back before this listener is here (a reloaded app is
    // still opening): whatever is waiting on this phone goes now, not a tick later.
    if (localRollCall(userId)?.id === call.id || Object.keys(readPending(call.id)).length) tick();
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', back);
    };
  }, [call, sync, userId]);

  const start = async () => {
    setBusy(true);
    setNotice(null);
    // This phone makes the id: a start sent twice is one roll call.
    const id = crypto.randomUUID();
    const startedAt = new Date().toISOString();
    try {
      const c = await staffApi.startRollCall({ id });
      setCall(c);
      setPending(readPending(c.id));
    } catch (e) {
      setOffline(true);
      const saved = noAnswer(e) ? savedOnSite(userId) : null;
      if (noAnswer(e) && !saved) setNotice('noSaved');
      if (saved) {
        // No signal: start from the list saved on this phone (decision 0071).
        const local = {
          id,
          startedAt,
          startedBy: userName,
          asOf: saved.asOf,
          people: saved.people,
        };
        keepLocalRollCall(userId, local);
        setLocalAsOf(saved.asOf);
        setCall(asRollCall(local));
        setPending(readPending(id));
      }
    } finally {
      setBusy(false);
    }
  };

  const toggle = (visitId: string, accounted: boolean) => {
    if (!call) return;
    const next = { ...readPending(call.id), [visitId]: accounted };
    writePending(call.id, next);
    setPending(next);
    void sync(call);
  };

  const finish = async () => {
    if (!call) return;
    setBusy(true);
    try {
      const latest = await sync(call);
      setCall(await staffApi.finishRollCall(latest.id));
      setConfirmFinish(false);
      loadHistory();
    } catch (e) {
      if (signedOutError(e)) setSignedOut(true);
      else setOffline(true);
    } finally {
      setBusy(false);
    }
  };

  if (call === undefined) return <p>{t('common.loading')}</p>;

  const people = (call?.people ?? []).map((p) => ({
    ...p,
    accounted: pending[p.visitId] ?? p.accountedAt !== null,
  }));
  const accounted = people.filter((p) => p.accounted).length;

  return (
    <>
      {/* A full touch target (WCAG 2.5.8), the same look as before. */}
      <Link
        href="/"
        className="inline-flex min-h-(--spacing-touch) items-center self-start text-sm font-medium text-accent underline underline-offset-4"
      >
        ← {t('rollCall.back')}
      </Link>
      <h1 className="text-[1.75rem] leading-tight sm:text-[2rem]">{t('rollCall.title')}</h1>
      {localAsOf ? (
        // Plainly: a list from this phone, not the site's, until it is sent.
        <Notice tone="warning">
          {t('rollCall.fromSaved', { time: formatTime(language, localAsOf) })}
        </Notice>
      ) : (
        offline &&
        (!call && savedAsOf ? (
          <Notice tone="warning">
            {t('rollCall.savedReady', { time: formatTime(language, savedAsOf) })}
          </Notice>
        ) : (
          notice !== 'noSaved' && <Notice tone="warning">{t('rollCall.offline')}</Notice>
        ))
      )}
      {notice === 'noSaved' && <Notice tone="warning">{t('rollCall.noSaved')}</Notice>}
      {notice === 'notKept' && <Notice tone="warning">{t('rollCall.notKept')}</Notice>}
      {signedOut && (
        <Notice tone="warning">
          {t('rollCall.signedOut')}{' '}
          {/* Out of the staff app: the sign-in page keeps what this phone holds. */}
          <Link
            href="~/login"
            className="inline-flex min-h-(--spacing-touch) items-center font-medium text-accent underline underline-offset-4"
          >
            {t('rollCall.signInAgain')}
          </Link>
        </Notice>
      )}
      {notice === 'joined' && <Notice tone="info">{t('rollCall.joined')}</Notice>}
      {/* Kiosk sign-ins this tablet has not sent yet are on no server list (decision 0090). */}
      {unsent.length > 0 && (
        <Notice tone="warning">
          {t('rollCall.notSent', { names: unsent.map((p) => p.visitorName).join(', ') })}
        </Notice>
      )}

      {!call || call.finishedAt ? (
        <>
          {call?.finishedAt ? (
            <FinishedCall call={call} />
          ) : (
            <p className="text-ink-muted">{t('rollCall.intro')}</p>
          )}
          <Button
            variant={call?.finishedAt ? 'secondary' : 'primary'}
            onClick={() => void start()}
            disabled={busy}
          >
            {t(call?.finishedAt ? 'rollCall.newCall' : 'rollCall.begin')}
          </Button>
        </>
      ) : (
        <>
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
            <p role="status" className="text-3xl font-semibold tabular-nums">
              {t('rollCall.count', { n: accounted, total: people.length })}
            </p>
            {people.length > accounted && (
              <p className="text-lg font-semibold text-danger">
                {t('rollCall.stillMissing', { n: people.length - accounted })}
              </p>
            )}
          </div>
          {people.length === 0 && <p className="text-ink-muted">{t('rollCall.nobody')}</p>}
          {/* Who is still missing first: that is who the wardens are looking for. */}
          {(
            [
              ['missing', people.filter((p) => !p.accounted)],
              ['accounted', people.filter((p) => p.accounted)],
            ] as const
          ).map(
            ([group, list]) =>
              list.length > 0 && (
                <section
                  key={group}
                  aria-labelledby={`group-${group}`}
                  className="flex flex-col gap-2"
                >
                  <h2 id={`group-${group}`} className="text-lg font-semibold">
                    {t(group === 'missing' ? 'rollCall.groupMissing' : 'rollCall.groupAccounted')}
                  </h2>
                  <ul className="flex flex-col gap-2">
                    {list.map((p) => (
                      <li key={p.visitId}>
                        <button
                          type="button"
                          aria-pressed={p.accounted}
                          onClick={() => {
                            toggle(p.visitId, !p.accounted);
                          }}
                          className="flex min-h-16 w-full items-center gap-3 rounded-(--radius-control) border-2 border-line px-4 py-3 text-left aria-pressed:border-accent aria-pressed:bg-accent/10"
                        >
                          {/* A box that fills with a check: plainly something to tap. */}
                          <span
                            aria-hidden
                            className={`flex size-8 shrink-0 items-center justify-center rounded-md border-2 text-lg font-bold ${
                              p.accounted
                                ? 'border-accent bg-accent text-accent-ink'
                                : 'border-ink-muted'
                            }`}
                          >
                            {p.accounted ? '✓' : ''}
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="block text-lg font-semibold [overflow-wrap:anywhere]">
                              {p.visitorName}
                            </span>
                            <span className="block text-sm text-ink-muted [overflow-wrap:anywhere]">
                              {[localize(p.visitorTypeName, language), p.company]
                                .filter(Boolean)
                                .join(' · ')}
                            </span>
                          </span>
                          <span
                            className={`shrink-0 text-sm font-semibold ${p.accounted ? 'text-accent' : 'text-danger'}`}
                          >
                            {t(p.accounted ? 'rollCall.here' : 'rollCall.tapWhenFound')}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              ),
          )}
          {locations ? (
            <p className="text-ink-muted">
              {t('rollCall.yourLocations', { names: locations.join(', ') })}
            </p>
          ) : confirmFinish ? (
            <div className="flex flex-col gap-2">
              <p className="font-semibold">
                {t('rollCall.confirmFinish', { n: people.length - accounted })}
              </p>
              <Button variant="danger" onClick={() => void finish()} disabled={busy}>
                {t('rollCall.finish')}
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setConfirmFinish(false);
                }}
              >
                {t('common.back')}
              </Button>
            </div>
          ) : (
            <Button
              variant="secondary"
              disabled={busy}
              onClick={() => {
                if (accounted < people.length) setConfirmFinish(true);
                else void finish();
              }}
            >
              {t('rollCall.finish')}
            </Button>
          )}
        </>
      )}

      {history.some((h) => h.finishedAt) && (
        <section className="flex flex-col gap-2">
          <h2 className="text-lg font-semibold">{t('rollCall.history')}</h2>
          <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
            {history
              .filter((h) => h.finishedAt)
              .map((h) => (
                <li key={h.id} className="px-4 py-3 text-sm tabular-nums">
                  {t('rollCall.historyItem', {
                    date: formatDateTime(language, h.startedAt),
                    n: h.accounted,
                    total: h.total,
                    name: h.startedBy,
                  })}
                </li>
              ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** After a roll call: who was not accounted for, ready to print and hand over. */
function FinishedCall({ call }: { call: RollCall }) {
  const { t, language } = useStaffI18n();
  const missing = call.people.filter((p) => !p.accountedAt);
  return (
    <>
      <Notice tone="info">
        {t('rollCall.finished', {
          time: formatTime(language, call.finishedAt ?? call.startedAt),
          n: call.people.length - missing.length,
          total: call.people.length,
        })}
      </Notice>
      {missing.length > 0 && (
        <section aria-labelledby="not-accounted" className="flex flex-col gap-2">
          <h2 id="not-accounted" className="text-lg font-semibold text-danger">
            {t('rollCall.notAccounted')}
          </h2>
          <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border-2 border-danger/40">
            {missing.map((p) => (
              <li key={p.visitId} className="px-4 py-3">
                <span className="block text-lg font-semibold [overflow-wrap:anywhere]">
                  {p.visitorName}
                </span>
                <span className="block text-sm text-ink-muted [overflow-wrap:anywhere]">
                  {[localize(p.visitorTypeName, language), p.company].filter(Boolean).join(' · ')}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <div className="print:hidden">
        <Button
          onClick={() => {
            window.print();
          }}
        >
          {t('rollCall.print')}
        </Button>
      </div>
    </>
  );
}
