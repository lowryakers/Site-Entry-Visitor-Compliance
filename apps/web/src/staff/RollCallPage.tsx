// Evacuation roll call (decision 0018). Built for a parking lot with one bar of
// signal: every tap shows at once and is kept on the phone until the server
// has it; other wardens' taps arrive every few seconds.
import type { RollCall, RollCallSummary } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useCallback, useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api, ApiError } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { formatDateTime, formatTime } from './format.ts';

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
  if (Object.keys(p).length) localStorage.setItem(pendingKey(id), JSON.stringify(p));
  else localStorage.removeItem(pendingKey(id));
};

export function RollCallPage() {
  const { t, language } = useStaffI18n();
  const [call, setCall] = useState<RollCall | null | undefined>(undefined);
  const [history, setHistory] = useState<RollCallSummary[]>([]);
  const [pending, setPending] = useState<Pending>({});
  const [offline, setOffline] = useState(false);
  const [confirmFinish, setConfirmFinish] = useState(false);
  const [busy, setBusy] = useState(false);

  const loadHistory = useCallback(() => {
    api.rollCalls().then(setHistory, () => undefined);
  }, []);

  // Sends any taps the server has not confirmed, then takes the latest list.
  const sync = useCallback(async (current: RollCall) => {
    const queued = readPending(current.id);
    let latest = current;
    try {
      for (const [visitId, accounted] of Object.entries(queued)) {
        latest = await api.markRollCall(current.id, { visitId, accounted });
        // Re-read: a tap made while this was in flight must not be lost. Only
        // the exact tap the server now has is cleared.
        const now = readPending(current.id);
        writePending(
          current.id,
          Object.fromEntries(
            Object.entries(now).filter(([k, v]) => !(k === visitId && v === accounted)),
          ),
        );
      }
      if (!Object.keys(readPending(current.id)).length && latest === current)
        latest = (await api.currentRollCall()) ?? current;
      setOffline(false);
    } catch (e) {
      // Finished on another phone: nothing more to send.
      if (e instanceof ApiError && e.status === 409) writePending(current.id, {});
      else setOffline(true);
    }
    setPending(readPending(current.id));
    setCall((prev) => (prev && prev.id === latest.id ? latest : prev));
  }, []);

  useEffect(() => {
    api.currentRollCall().then(
      (c) => {
        setCall(c);
        if (c) setPending(readPending(c.id));
      },
      () => {
        setCall(null);
        setOffline(true);
      },
    );
    loadHistory();
  }, [loadHistory]);

  useEffect(() => {
    if (!call || call.finishedAt) return;
    const tick = () => void sync(call);
    const timer = setInterval(tick, SYNC_MS);
    window.addEventListener('online', tick);
    return () => {
      clearInterval(timer);
      window.removeEventListener('online', tick);
    };
  }, [call, sync]);

  const start = async () => {
    setBusy(true);
    try {
      const c = await api.startRollCall();
      setCall(c);
      setPending(readPending(c.id));
    } catch {
      setOffline(true);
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
      await sync(call);
      setCall(await api.finishRollCall(call.id));
      setConfirmFinish(false);
      loadHistory();
    } catch {
      setOffline(true);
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
      <Link href="/" className="text-sm font-medium text-accent underline underline-offset-4">
        ← {t('rollCall.back')}
      </Link>
      <h1 className="text-[1.75rem] leading-tight sm:text-[2rem]">{t('rollCall.title')}</h1>
      {offline && <Notice tone="warning">{t('rollCall.offline')}</Notice>}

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
          {confirmFinish ? (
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
