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
import { Card } from './parts.tsx';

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
    <div className="flex w-full max-w-2xl flex-col gap-4 sm:gap-6">
      {/* PageTitle's heading, focusable from code (parts.tsx's takes no ref). */}
      <h1 ref={heading} tabIndex={-1} className="text-title text-ink outline-none">
        {t('cancel.title')}
      </h1>
      {error && <Notice tone="warning">{error}</Notice>}
      <WhatHappens billing={billing} />
      <DownloadEverything />
      <section className="flex flex-col gap-4">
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
          className="btn btn-quiet -ms-2 self-start px-2"
        >
          {t('cancel.skip')}
        </button>
        {withNote && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={noteId} className="text-sm font-semibold">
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
              className="field py-2 leading-relaxed"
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
          <Link href="/billing" className="btn btn-secondary">
            {t('cancel.keep')}
          </Link>
        </div>
      </section>
    </div>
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
    <Card labelledBy="everything-title">
      <h2 id="everything-title" className="text-heading">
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
                    // Both quiet: the page's one main action is Continue, below.
                    className="btn btn-secondary py-2"
                  >
                    {t('export.pdf')}
                  </a>
                  <a
                    href={href('csv', range)}
                    download
                    {...(several ? { 'aria-label': `${t('export.csv')}, ${label}` } : {})}
                    className="btn btn-secondary py-2"
                  >
                    {t('export.csv')}
                  </a>
                </div>
              </div>
            );
          })}
        </>
      )}
    </Card>
  );
}
