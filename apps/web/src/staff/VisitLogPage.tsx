import type { VisitSummary } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice, TextField } from '../ui/ui.tsx';
import { useScrollRestore } from '../ui/useScrollRestore.ts';
import { AuditorShare } from './AuditorShare.tsx';
import { documentFlags, documentsOk, formatDateTime, visitStatus } from './format.ts';
import { Badge, PageTitle } from './parts.tsx';

export function VisitLogPage({ canExport }: { canExport: boolean }) {
  const { t, language } = useStaffI18n();
  const [q, setQ] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [visits, setVisits] = useState<VisitSummary[] | null>(null);
  const [failed, setFailed] = useState(false);
  useScrollRestore(visits !== null);

  // A search or a date is set: "no match", not "nothing yet".
  const filtered = q.trim() !== '' || fromDate !== '';

  useEffect(() => {
    let current = true;
    // Typing settles before searching, so each keystroke is not a request.
    const timer = setTimeout(() => {
      const from = fromDate ? new Date(`${fromDate}T00:00:00`).toISOString() : undefined;
      api.visits({ q: q.trim() || undefined, from }).then(
        (v) => {
          if (current) {
            setVisits(v);
            setFailed(false);
          }
        },
        () => {
          if (current) setFailed(true);
        },
      );
    }, 250);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q, fromDate]);

  return (
    <>
      <PageTitle title={t('log.title')} />
      {/* At a small site the log is mostly opened for an audit, so this comes first. */}
      {canExport && <ExportPanel />}
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <TextField label={t('log.search')} value={q} onChange={setQ} maxLength={100} />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="log-from" className="text-sm font-medium">
            {t('log.from')}
          </label>
          <input
            id="log-from"
            type="date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
            }}
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 text-base"
          />
        </div>
      </div>
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
      {visits?.length === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-(--radius-card) border border-line bg-paper p-6 sm:p-8">
          {filtered ? (
            <>
              <p className="text-lg">{t('log.empty')}</p>
              <button
                type="button"
                onClick={() => {
                  setQ('');
                  setFromDate('');
                }}
                className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line bg-paper px-4 font-semibold hover:bg-surface active:bg-line"
              >
                {t('log.clear')}
              </button>
            </>
          ) : (
            <>
              <p className="text-lg">{t('log.none')}</p>
              <Link
                href="/qr"
                className="flex min-h-(--spacing-touch) items-center font-semibold text-accent underline underline-offset-4"
              >
                {t('onSite.openQr')}
              </Link>
            </>
          )}
        </div>
      )}
      {visits !== null && visits.length > 0 && (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper shadow-xs">
          {visits.map((v) => (
            <li key={v.id}>
              <Link
                href={`/visits/${v.id}`}
                className="flex min-w-0 flex-col gap-0.5 px-4 py-3 [overflow-wrap:anywhere] hover:bg-surface active:bg-line sm:px-6"
              >
                <span className="font-semibold">{v.visitorName}</span>
                <span className="text-sm text-ink-muted tabular-nums">
                  {[
                    localize(v.visitorTypeName, language),
                    v.company,
                    formatDateTime(language, v.signedInAt),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                </span>
                <span className="text-sm text-ink-muted tabular-nums">{visitStatus(t, v)}</span>
                {documentFlags(t, v.documents).length > 0 && (
                  <span className="text-sm font-semibold text-danger">
                    {documentFlags(t, v.documents).join(' · ')}
                  </span>
                )}
                {documentsOk(t, v.documents).length > 0 && (
                  <span className="flex flex-wrap gap-1 pt-1">
                    {documentsOk(t, v.documents).map((ok) => (
                      <Badge key={ok}>{ok}</Badge>
                    ))}
                  </span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

/** A calendar date on this device, as YYYY-MM-DD. */
const localDay = (d: Date) => new Intl.DateTimeFormat('en-CA').format(d);

const DATE_INPUT =
  'min-h-(--spacing-touch) w-full rounded-(--radius-control) border border-field bg-paper px-3 text-base';
const DOWNLOAD =
  'flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-4 text-center font-semibold';

/**
 * The records an auditor asks for, as three plain downloads: no page to wait on,
 * nothing to configure. The last twelve months are chosen already. Below them,
 * the same dates as a link the auditor opens themselves (decision 0075).
 */
function ExportPanel() {
  const { t, language } = useStaffI18n();
  const [to, setTo] = useState(() => localDay(new Date()));
  const [from, setFrom] = useState(() => localDay(new Date(Date.now() - 364 * 86_400_000)));
  const valid =
    Boolean(from && to) && from <= to && Date.parse(to) - Date.parse(from) <= 366 * 86_400_000;
  const href = (file: 'visits.pdf' | 'visits.csv' | 'roll-calls.csv') =>
    `/api/staff/exports/${file}?${new URLSearchParams({ from, to, language }).toString()}`;

  return (
    <section
      aria-labelledby="export-title"
      className="flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6"
    >
      <h2 id="export-title" className="text-lg font-semibold">
        {t('export.title')}
      </h2>
      <p className="text-sm text-ink-muted">{t('export.intro')}</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="export-from" className="text-sm font-medium">
            {t('export.from')}
          </label>
          <input
            id="export-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
            className={DATE_INPUT}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="export-to" className="text-sm font-medium">
            {t('export.to')}
          </label>
          <input
            id="export-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
            className={DATE_INPUT}
          />
        </div>
      </div>
      {valid ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <a
            href={href('visits.pdf')}
            download
            className={`${DOWNLOAD} bg-accent text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]`}
          >
            {t('export.pdf')}
          </a>
          <a
            href={href('visits.csv')}
            download
            className={`${DOWNLOAD} border border-line hover:bg-surface active:bg-line`}
          >
            {t('export.csv')}
          </a>
          <a
            href={href('roll-calls.csv')}
            download
            className={`${DOWNLOAD} border border-line hover:bg-surface active:bg-line sm:col-span-2`}
          >
            {t('export.rollCalls')}
          </a>
        </div>
      ) : (
        <p role="alert" className="text-sm font-medium text-danger">
          {t('export.invalid')}
        </p>
      )}
      <AuditorShare from={from} to={to} valid={valid} />
    </section>
  );
}
