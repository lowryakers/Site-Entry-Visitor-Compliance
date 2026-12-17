// "Cancel plan": one screen, then on to Stripe's cancel page. It says first what
// cancelling means (nothing more is charged, and until when the records can be
// downloaded), offers every record to download now, and asks why, optionally:
// "Skip and cancel" goes straight on (decision 0069). A reason picked may bring
// an offer on Stripe's page that fits it (decision 0038); the page itself never
// mentions or promises one, and keeping the plan is as easy as continuing.
import type { BillingState, ExportHistory } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import {
  EXPORT_WINDOW_DAYS,
  NOTE_MAX,
  REASONS_WITH_NOTE,
  RETENTION_REASONS,
  type RetentionReason,
} from '@app/shared/retention';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'wouter';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, ChoiceGroup, Notice } from '../ui/ui.tsx';
import { formatDate, formatDay } from './format.ts';

const DAY = 86_400_000;

export function CancelPage({ billing }: { billing: BillingState }) {
  const { t } = useStaffI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const noteId = useId();
  const [reason, setReason] = useState<RetentionReason | undefined>(undefined);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Focus lands on the heading, so a screen reader starts at the top: what cancelling means.
  useEffect(() => {
    heading.current?.focus();
  }, []);

  const withNote = reason !== undefined && REASONS_WITH_NOTE.includes(reason);
  // "Skip and cancel" sends no reason, whatever is picked; Continue sends the one picked, if any.
  const go = async (given: RetentionReason | undefined) => {
    setBusy(true);
    setError(null);
    try {
      const { url } = await staffApi.billingCancel(
        given === undefined
          ? {}
          : {
              reason: given,
              ...(REASONS_WITH_NOTE.includes(given) && note.trim() !== ''
                ? { note: note.trim() }
                : {}),
            },
      );
      window.location.assign(url);
    } catch {
      setError(t('billing.portalFailed', { email: COMPANY.email }));
      setBusy(false);
    }
  };

  return (
    <>
      <h1
        ref={heading}
        tabIndex={-1}
        className="text-[1.75rem] leading-tight text-ink outline-none sm:text-[2rem]"
      >
        {t('cancel.title')}
      </h1>
      {error && <Notice tone="warning">{error}</Notice>}
      <WhatHappens billing={billing} />
      <DownloadEverything />
      <section className="flex max-w-xl flex-col gap-4">
        <ChoiceGroup
          legend={t('cancel.legend')}
          options={RETENTION_REASONS.map((value) => ({
            value,
            label: t(`cancel.reason.${value}`),
          }))}
          value={reason}
          onChange={(value) => {
            setReason(value as RetentionReason);
          }}
        />
        {/* No reason needed: straight on to Stripe's cancel page, with no offer. */}
        <button
          type="button"
          disabled={busy}
          onClick={() => void go(undefined)}
          className="flex min-h-(--spacing-touch) min-w-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4 disabled:opacity-60"
        >
          {t('cancel.skip')}
        </button>
        {withNote && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-sm font-medium">
              {t(
                reason === 'other'
                  ? 'cancel.noteOther'
                  : reason === 'switching'
                    ? 'cancel.noteSwitching'
                    : 'cancel.noteMissing',
              )}
            </label>
            <textarea
              id={noteId}
              value={note}
              maxLength={NOTE_MAX}
              rows={4}
              onChange={(e) => {
                setNote(e.target.value);
              }}
              aria-describedby={`${noteId}-left`}
              className="min-h-(--spacing-touch) rounded-(--radius-control) border border-field bg-paper px-3 py-2 text-base leading-relaxed outline-none focus:border-accent focus:ring-2 focus:ring-accent/30"
            />
            <p id={`${noteId}-left`} className="text-sm text-ink-muted tabular-nums">
              {t('cancel.noteLeft', { n: NOTE_MAX - note.length })}
            </p>
          </div>
        )}
        <p className="text-ink-muted">{t('cancel.next')}</p>
        {/* Continuing and keeping the plan carry the same weight. */}
        <div className="grid gap-3 sm:grid-cols-2">
          <Button disabled={busy} onClick={() => void go(reason)}>
            {t('cancel.continue')}
          </Button>
          <Link
            href="/billing"
            className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-field bg-paper px-5 text-base font-semibold text-ink hover:bg-surface active:bg-line"
          >
            {t('cancel.keep')}
          </Link>
        </div>
      </section>
    </>
  );
}

/** What cancelling means, before anything else: no more charges, and the records' last day. */
function WhatHappens({ billing }: { billing: BillingState }) {
  const { t, language } = useStaffI18n();
  // A trial ends at its trial's end; a paid plan at the end of the period paid for (decision 0037).
  const ends =
    billing.status === 'trialing'
      ? (billing.trialEnd ?? billing.currentPeriodEnd)
      : billing.currentPeriodEnd;
  const days = EXPORT_WINDOW_DAYS;
  return (
    <Notice>
      <p>
        {ends
          ? t('cancel.noCharge', { date: formatDate(language, ends) })
          : t('cancel.noChargeNoDate')}
      </p>
      <p className="mt-1">
        {ends
          ? t('cancel.recordsUntil', {
              // The 30-day export window after the plan ends (decision 0021).
              date: formatDate(language, new Date(Date.parse(ends) + days * DAY).toISOString()),
              days,
            })
          : t('cancel.recordsNoDate', { days })}
      </p>
    </Notice>
  );
}

const DOWNLOAD =
  'flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-4 text-center font-semibold';

/**
 * Every record the site has kept, through the visit log's own two downloads: one
 * audit packet and one spreadsheet, or a pair per year when the history is
 * longer than one export may be (decision 0069).
 */
function DownloadEverything() {
  const { t, language } = useStaffI18n();
  const [history, setHistory] = useState<ExportHistory | 'failed' | null>(null);
  useEffect(() => {
    let live = true;
    staffApi.exportHistory().then(
      (h) => {
        if (live) setHistory(h);
      },
      () => {
        if (live) setHistory('failed');
      },
    );
    return () => {
      live = false;
    };
  }, []);
  const href = (format: 'pdf' | 'csv', range: { from: string; to: string }) =>
    `/api/staff/exports/visits.${format}?${new URLSearchParams({ ...range, language }).toString()}`;

  return (
    <section
      aria-labelledby="everything-title"
      className="flex max-w-xl flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6"
    >
      <h2 id="everything-title" className="text-lg font-semibold">
        {t('cancel.download.title')}
      </h2>
      {history === null ? (
        <p className="text-sm text-ink-muted">{t('common.loading')}</p>
      ) : history === 'failed' ? (
        <p role="alert" className="text-sm font-medium text-danger">
          {t('cancel.download.failed')}
        </p>
      ) : history.ranges.length === 0 ? (
        <p className="text-sm text-ink-muted">{t('cancel.download.none')}</p>
      ) : (
        <>
          <p className="text-sm text-ink-muted">{t('cancel.download.intro')}</p>
          {history.ranges.length > 1 && (
            <p className="text-sm text-ink-muted">{t('cancel.download.years')}</p>
          )}
          {history.ranges.map((range) => {
            const several = history.ranges.length > 1;
            const label = t('cancel.download.range', {
              from: formatDay(language, range.from),
              to: formatDay(language, range.to),
            });
            return (
              <div key={range.from} className="flex flex-col gap-2">
                {several && <p className="text-sm font-medium tabular-nums">{label}</p>}
                <div className="grid gap-2 sm:grid-cols-2">
                  <a
                    href={href('pdf', range)}
                    download
                    {...(several ? { 'aria-label': `${t('export.pdf')}, ${label}` } : {})}
                    className={`${DOWNLOAD} bg-accent text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]`}
                  >
                    {t('export.pdf')}
                  </a>
                  <a
                    href={href('csv', range)}
                    download
                    {...(several ? { 'aria-label': `${t('export.csv')}, ${label}` } : {})}
                    className={`${DOWNLOAD} border border-line hover:bg-surface active:bg-line`}
                  >
                    {t('export.csv')}
                  </a>
                </div>
              </div>
            );
          })}
        </>
      )}
    </section>
  );
}
