// The auditor's page (decision 0082): one site's records for one range, shared
// by its owner or an admin for a limited time. Read, search, check, download;
// nothing here changes a record. A separate download, like the booking pages.
import type { AuditorCheck, AuditorView, AuditorVisits } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { ApiError } from '../api.ts';
import { auditorApi } from '../auditor-api.ts';
import { useAuditorI18n, type AuditorTranslate } from '../i18n/auditor.tsx';
import { Button, Notice, Screen, TextField } from '../ui/ui.tsx';

const dateIn = (language: string, tz: string, iso: string) =>
  new Intl.DateTimeFormat(language, { timeZone: tz, dateStyle: 'medium' }).format(new Date(iso));
const timeIn = (language: string, tz: string, iso: string) =>
  new Intl.DateTimeFormat(language, {
    timeZone: tz,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));

const CARD =
  'flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs';

export function AuditorPage({ token }: { token: string }) {
  const { t, language } = useAuditorI18n();
  const [view, setView] = useState<AuditorView | 'gone' | 'failed' | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let current = true;
    auditorApi.view(token).then(
      (v) => {
        if (current) setView(v);
      },
      (err: unknown) => {
        if (current) setView(err instanceof ApiError && err.status === 404 ? 'gone' : 'failed');
      },
    );
    return () => {
      current = false;
    };
  }, [token, attempt]);

  if (view === null) return <Screen title={t('common.loading')} />;
  if (view === 'gone')
    return (
      <Screen title={t('auditor.ended')}>
        <p className="text-lg text-ink-muted">{t('auditor.endedNote')}</p>
      </Screen>
    );
  if (view === 'failed')
    return (
      <Screen title={t('auditor.title')}>
        <Notice tone="warning">{t('auditor.loadFailed')}</Notice>
        <Button
          onClick={() => {
            setView(null);
            setAttempt((n) => n + 1);
          }}
        >
          {t('auditor.retry')}
        </Button>
      </Screen>
    );

  return (
    <Screen eyebrow={view.organizationName} title={t('auditor.title')}>
      <p className="text-base">
        {t('auditor.intro', { site: view.organizationName, from: view.from, to: view.to })}
      </p>
      <p className="text-sm text-ink-muted">
        {t('auditor.until', {
          date: dateIn(
            language,
            view.timezone,
            new Date(Date.parse(view.expiresAt) - 1).toISOString(),
          ),
        })}
      </p>
      <section aria-labelledby="packet-title" className={CARD}>
        <h2 id="packet-title" className="sr-only">
          {t('auditor.packet')}
        </h2>
        <a
          href={auditorApi.packetHref(token, language)}
          download
          className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) bg-accent px-4 text-center font-semibold text-accent-ink hover:bg-accent-strong"
        >
          {t('auditor.packet')}
        </a>
        <p className="text-sm text-ink-muted">{t('auditor.packetNote')}</p>
      </section>
      <Seal view={view} t={t} />
      <Check token={token} t={t} />
      <Search token={token} view={view} t={t} language={language} />
    </Screen>
  );
}

function Seal({ view, t }: { view: AuditorView; t: AuditorTranslate }) {
  return (
    <section aria-labelledby="seal-title" className={CARD}>
      <h2 id="seal-title" className="text-lg font-semibold">
        {t('auditor.seal.title')}
      </h2>
      {view.seal ? (
        <>
          <p>{t('auditor.seal.newest', { day: view.seal.day })}</p>
          <p className="font-mono text-sm [overflow-wrap:anywhere]" data-testid="seal-hash">
            {view.seal.hash}
          </p>
        </>
      ) : (
        <p>{t('auditor.seal.none')}</p>
      )}
      <p className="text-sm text-ink-muted">{t('auditor.seal.note')}</p>
    </section>
  );
}

function Check({ token, t }: { token: string; t: AuditorTranslate }) {
  const [result, setResult] = useState<AuditorCheck | 'failed' | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    setResult(null);
    try {
      setResult(await auditorApi.check(token));
    } catch {
      setResult('failed');
    } finally {
      setBusy(false);
    }
  };
  return (
    <section aria-labelledby="check-title" className={CARD}>
      <h2 id="check-title" className="text-lg font-semibold">
        {t('auditor.check.title')}
      </h2>
      <p className="text-sm text-ink-muted">{t('auditor.check.intro')}</p>
      <Button variant="secondary" disabled={busy} onClick={() => void run()} testId="check">
        {busy ? t('auditor.check.running') : t('auditor.check.button')}
      </Button>
      <div role="status" aria-live="polite" className="flex flex-col gap-2">
        {result === 'failed' && (
          <p className="font-medium text-danger">{t('auditor.check.failed')}</p>
        )}
        {result && result !== 'failed' && <CheckResult result={result} t={t} />}
      </div>
    </section>
  );
}

function CheckResult({ result, t }: { result: AuditorCheck; t: AuditorTranslate }) {
  const bad = result.wordings.filter((w) => !w.matches);
  const { seals } = result;
  const mark = (ok: boolean) => (
    <span aria-hidden="true" className={ok ? 'text-accent' : 'text-danger'}>
      {ok ? '✓ ' : '✗ '}
    </span>
  );
  return (
    <ul className="flex flex-col gap-2" data-testid="check-result">
      <li className={bad.length ? 'font-semibold text-danger' : ''}>
        {mark(bad.length === 0)}
        {result.wordings.length === 0
          ? t('auditor.check.noWordings')
          : bad.length === 0
            ? t('auditor.check.wordingsOk', { n: result.wordings.length })
            : bad
                .map((w) => t('auditor.check.wordingBad', { title: w.title, revision: w.revision }))
                .join(' ')}
      </li>
      <li className={seals.broken.length ? 'font-semibold text-danger' : ''}>
        {/* Nothing sealed is nothing checked: no mark either way. */}
        {(seals.checked > 0 || seals.broken.length > 0) && mark(seals.broken.length === 0)}
        {seals.broken.length
          ? t('auditor.check.sealsBroken', { n: seals.broken.length, day: seals.broken[0] ?? '' })
          : seals.checked
            ? t('auditor.check.sealsOk', { n: seals.checked })
            : t('auditor.check.noSeals')}
      </li>
      {seals.checked > 0 && seals.unsealed > 0 && (
        <li className="text-sm text-ink-muted">
          {t('auditor.check.unsealed', { n: seals.unsealed })}
        </li>
      )}
      {seals.pastPeriod > 0 && (
        <li className="text-sm text-ink-muted">
          {t('auditor.check.pastPeriod', { n: seals.pastPeriod })}
        </li>
      )}
    </ul>
  );
}

function Search({
  token,
  view,
  t,
  language,
}: {
  token: string;
  view: AuditorView;
  t: AuditorTranslate;
  language: 'en' | 'es';
}) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<AuditorVisits | 'failed' | null>(null);
  useEffect(() => {
    let current = true;
    // Typing settles before searching, so each keystroke is not a request.
    const timer = setTimeout(() => {
      auditorApi.search(token, q.trim()).then(
        (r) => {
          if (current) setFound(r);
        },
        () => {
          if (current) setFound('failed');
        },
      );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [token, q]);
  return (
    <section aria-labelledby="visits-title" className="flex flex-col gap-3">
      <h2 id="visits-title" className="text-lg font-semibold">
        {t('auditor.visits.title')}
      </h2>
      <TextField label={t('auditor.search')} value={q} onChange={setQ} maxLength={100} />
      {found === 'failed' && <Notice tone="warning">{t('auditor.loadFailed')}</Notice>}
      {found && found !== 'failed' && found.visits.length === 0 && (
        <p className="text-ink-muted">{t('auditor.visits.none')}</p>
      )}
      {found && found !== 'failed' && found.visits.length > 0 && (
        <>
          <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper">
            {found.visits.map((v) => (
              <li
                key={v.id}
                className="flex min-w-0 flex-col gap-0.5 px-4 py-3 [overflow-wrap:anywhere]"
              >
                <span className="font-semibold">{v.visitorName}</span>
                <span className="text-sm text-ink-muted tabular-nums">
                  {[
                    localize(v.visitorTypeName, language),
                    v.company,
                    v.locationName,
                    timeIn(language, view.timezone, v.signedInAt),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span className="text-sm text-ink-muted tabular-nums">
                  {v.signedOutAt
                    ? t('auditor.visit.out', { at: timeIn(language, view.timezone, v.signedOutAt) })
                    : t('auditor.visit.stillIn')}
                  {' · '}
                  {t('auditor.visit.signatures', { n: v.signatures })}
                </span>
              </li>
            ))}
          </ul>
          {found.more && (
            <p className="text-sm text-ink-muted">
              {t('auditor.visits.more', { n: found.visits.length })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
