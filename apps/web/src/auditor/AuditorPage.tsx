// The auditor's page (decision 0082): one site's records for one range, shared
// by its owner or an admin for a limited time. Read, search, check, download;
// nothing here changes a record. A separate download, like the booking pages.
import type { AuditorCheck, AuditorView, AuditorVisits } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { ApiError } from '../api.ts';
import { auditorApi } from '../auditor-api.ts';
import { useAuditorI18n, type AuditorTranslate } from '../i18n/auditor.tsx';
import { LinkCard, LinkScreen } from '../links/LinkScreen.tsx';
import { Button, Notice, TextField } from '../ui/ui.tsx';

const dateIn = (language: string, tz: string, iso: string) =>
  new Intl.DateTimeFormat(language, { timeZone: tz, dateStyle: 'medium' }).format(new Date(iso));
const timeIn = (language: string, tz: string, iso: string) =>
  new Intl.DateTimeFormat(language, {
    timeZone: tz,
    dateStyle: 'medium',
    timeStyle: 'short',
  }).format(new Date(iso));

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

  if (view === null) return <LinkScreen title={t('common.loading')} />;
  if (view === 'gone')
    return <LinkScreen title={t('auditor.ended')} lede={<p>{t('auditor.endedNote')}</p>} />;
  if (view === 'failed')
    return (
      <LinkScreen
        title={t('auditor.title')}
        footer={
          <Button
            onClick={() => {
              setView(null);
              setAttempt((n) => n + 1);
            }}
          >
            {t('auditor.retry')}
          </Button>
        }
      >
        <Notice tone="warning">{t('auditor.loadFailed')}</Notice>
      </LinkScreen>
    );

  return (
    <LinkScreen
      eyebrow={view.organizationName}
      title={t('auditor.title')}
      lede={
        <>
          <p className="text-ink">
            {t('auditor.intro', { site: view.organizationName, from: view.from, to: view.to })}
          </p>
          <p className="text-base">
            {t('auditor.until', {
              date: dateIn(
                language,
                view.timezone,
                new Date(Date.parse(view.expiresAt) - 1).toISOString(),
              ),
            })}
          </p>
        </>
      }
    >
      {/* The page's one main action: the whole record, as one file. */}
      <LinkCard labelledBy="packet-title" className="sm:flex-row sm:items-center sm:gap-6">
        <h2 id="packet-title" className="sr-only">
          {t('auditor.packet')}
        </h2>
        <a
          href={auditorApi.packetHref(token, language)}
          download
          className="btn btn-primary w-full sm:w-auto sm:shrink-0"
        >
          {t('auditor.packet')}
        </a>
        <p className="text-sm text-ink-muted">{t('auditor.packetNote')}</p>
      </LinkCard>
      <div className="grid gap-6 md:grid-cols-2">
        <Seal view={view} t={t} />
        <Check token={token} t={t} />
      </div>
      <Search token={token} view={view} t={t} language={language} />
    </LinkScreen>
  );
}

function Seal({ view, t }: { view: AuditorView; t: AuditorTranslate }) {
  return (
    <LinkCard labelledBy="seal-title">
      <h2 id="seal-title" className="text-heading text-ink">
        {t('auditor.seal.title')}
      </h2>
      {view.seal ? (
        <>
          <p>{t('auditor.seal.newest', { day: view.seal.day })}</p>
          <p
            className="rounded-(--radius-control) bg-surface p-3 font-mono text-sm [overflow-wrap:anywhere]"
            data-testid="seal-hash"
          >
            {view.seal.hash}
          </p>
        </>
      ) : (
        <p>{t('auditor.seal.none')}</p>
      )}
      <p className="text-sm text-ink-muted">{t('auditor.seal.note')}</p>
    </LinkCard>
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
    <LinkCard labelledBy="check-title">
      <h2 id="check-title" className="text-heading text-ink">
        {t('auditor.check.title')}
      </h2>
      <p className="text-sm text-ink-muted">{t('auditor.check.intro')}</p>
      <Button variant="secondary" disabled={busy} onClick={() => void run()} testId="check">
        {busy ? t('auditor.check.running') : t('auditor.check.button')}
      </Button>
      <div role="status" aria-live="polite" className="flex flex-col gap-2 empty:absolute">
        {result === 'failed' && (
          <p className="font-medium text-danger">{t('auditor.check.failed')}</p>
        )}
        {result && result !== 'failed' && <CheckResult result={result} t={t} />}
      </div>
    </LinkCard>
  );
}

function CheckResult({ result, t }: { result: AuditorCheck; t: AuditorTranslate }) {
  const bad = result.wordings.filter((w) => !w.matches);
  const { seals } = result;
  const mark = (ok: boolean) => (
    <span aria-hidden="true" className={`font-bold ${ok ? 'text-accent' : 'text-danger'}`}>
      {ok ? '✓ ' : '✗ '}
    </span>
  );
  return (
    <ul
      className="flex flex-col gap-2 border-t border-line pt-3 [overflow-wrap:anywhere]"
      data-testid="check-result"
    >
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
    <LinkCard labelledBy="visits-title">
      <h2 id="visits-title" className="text-heading text-ink">
        {t('auditor.visits.title')}
      </h2>
      <div className="sm:max-w-md">
        <TextField label={t('auditor.search')} value={q} onChange={setQ} maxLength={100} />
      </div>
      {found === 'failed' && <Notice tone="warning">{t('auditor.loadFailed')}</Notice>}
      {found && found !== 'failed' && found.visits.length === 0 && (
        <p className="text-ink-muted">{t('auditor.visits.none')}</p>
      )}
      {found && found !== 'failed' && found.visits.length > 0 && (
        <>
          {/* One stacked row a visit, at every width: never squeezed columns. */}
          <ul className="-mx-5 flex flex-col divide-y divide-line border-y border-line sm:-mx-7">
            {found.visits.map((v) => (
              <li
                key={v.id}
                className="flex min-w-0 flex-col gap-1 px-5 py-4 [overflow-wrap:anywhere] sm:px-7"
              >
                <span className="font-semibold text-ink">{v.visitorName}</span>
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
    </LinkCard>
  );
}
