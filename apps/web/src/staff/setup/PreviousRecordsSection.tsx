// Records from the site's previous system (decision 0060): an owner or admin
// keeps the visitor records from before Entrisa here, as CSV or PDF. They are
// listed in the audit packet, never mixed into Entrisa's own records.
import type { PreviousRecord } from '@app/shared';
import { useEffect, useId, useState } from 'react';
import { api } from '../../api.ts';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Notice } from '../../ui/ui.tsx';
import { formatDate } from '../format.ts';
import { failureReason } from './SetupPage.tsx';

const DATE_INPUT =
  'min-h-(--spacing-touch) w-full rounded-(--radius-control) border border-field bg-paper px-3 text-base';
const QUIET_BUTTON =
  'min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface active:bg-line';

/** A calendar day ("2025-12-31") in the viewer's language, without moving it a day. */
const day = (language: string, iso: string) => formatDate(language, `${iso}T12:00:00`);

const size = (bytes: number) =>
  bytes < 1024 * 1024
    ? `${String(Math.max(1, Math.round(bytes / 1024)))} KB`
    : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;

export function PreviousRecordsSection({ onLoaded }: { onLoaded?: () => void }) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [records, setRecords] = useState<PreviousRecord[] | null>(null);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    api
      .previousRecords()
      .then((list) => {
        if (live) setRecords(list);
      })
      .catch((err: unknown) => {
        if (live) {
          setRecords([]);
          setStatus({
            tone: 'warning',
            text: t('setup.saveFailed', { reason: failureReason(err) }),
          });
        }
      })
      .finally(() => onLoaded?.());
    return () => {
      live = false;
    };
    // Loaded once, when Setup opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const datesValid = (from === '' && to === '') || (from !== '' && to !== '' && from <= to);

  const upload = async (file: File) => {
    if (!datesValid) return;
    setBusy(true);
    setStatus(null);
    try {
      const added = await api.uploadPreviousRecord(file, from && to ? { from, to } : null);
      setRecords((list) => [added, ...(list ?? [])]);
      setStatus({ tone: 'info', text: t('previous.uploaded', { name: added.filename }) });
      setFrom('');
      setTo('');
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const remove = async (record: PreviousRecord) => {
    setBusy(true);
    setStatus(null);
    try {
      setRecords(await api.deletePreviousRecord(record.id));
      setConfirming(null);
      setStatus({ tone: 'info', text: t('previous.deleted', { name: record.filename }) });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl">
        {t('previous.title')}
      </h2>
      <p className="text-ink-muted">{t('previous.hint')}</p>

      {records === null ? (
        <p>{t('common.loading')}</p>
      ) : records.length === 0 ? (
        <p className="rounded-(--radius-control) border border-dashed border-line p-4 text-ink-muted">
          {t('previous.empty')}
        </p>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
          {records.map((r) => (
            <li key={r.id} className="flex flex-col gap-2 px-4 py-3">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="min-w-0">
                  <a
                    href={api.previousRecordUrl(r.id)}
                    download={r.filename}
                    aria-label={t('previous.download', { name: r.filename })}
                    className="inline-flex min-h-(--spacing-touch) items-center font-semibold break-all text-accent underline underline-offset-4"
                  >
                    {r.filename}
                  </a>
                  <span className="block text-sm text-ink-muted">
                    {r.coveredFrom && r.coveredTo
                      ? t('previous.covers', {
                          from: day(language, r.coveredFrom),
                          to: day(language, r.coveredTo),
                        })
                      : t('previous.noDates')}
                  </span>
                  <span className="block text-sm text-ink-muted">
                    {t('previous.by', {
                      date: formatDate(language, r.uploadedAt),
                      name: r.uploadedBy,
                      size: size(r.sizeBytes),
                    })}
                  </span>
                </span>
                {confirming !== r.id && (
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setConfirming(r.id);
                    }}
                    aria-label={t('previous.deleteLabel', { name: r.filename })}
                    className={QUIET_BUTTON}
                  >
                    {t('previous.delete')}
                  </button>
                )}
              </div>
              {confirming === r.id && (
                <div
                  role="group"
                  aria-label={t('previous.confirm', { name: r.filename })}
                  className="flex flex-wrap items-center gap-2 rounded-(--radius-control) bg-surface p-3"
                >
                  <p className="w-full text-sm font-medium">
                    {t('previous.confirm', { name: r.filename })}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void remove(r)}
                    className="min-h-(--spacing-touch) rounded-(--radius-control) bg-danger px-4 text-sm font-semibold text-white"
                  >
                    {t('previous.confirmYes')}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => {
                      setConfirming(null);
                    }}
                    className={QUIET_BUTTON}
                  >
                    {t('previous.keep')}
                  </button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t('previous.dates')}</legend>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-from`} className="text-sm">
              {t('previous.from')}
            </label>
            <input
              id={`${id}-from`}
              type="date"
              value={from}
              onChange={(e) => {
                setFrom(e.target.value);
              }}
              className={DATE_INPUT}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-to`} className="text-sm">
              {t('previous.to')}
            </label>
            <input
              id={`${id}-to`}
              type="date"
              value={to}
              onChange={(e) => {
                setTo(e.target.value);
              }}
              className={DATE_INPUT}
            />
          </div>
        </div>
        {!datesValid && (
          <p role="alert" className="text-sm font-medium text-danger">
            {t('previous.datesInvalid')}
          </p>
        )}
      </fieldset>

      <label
        htmlFor={`${id}-file`}
        aria-disabled={busy || !datesValid}
        className="flex min-h-(--spacing-touch) cursor-pointer items-center self-start rounded-(--radius-control) border border-line bg-paper px-4 text-sm font-semibold hover:bg-surface active:bg-line has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        {busy ? t('previous.uploading') : t('previous.choose')}
        <input
          id={`${id}-file`}
          type="file"
          accept=".csv,.pdf,text/csv,application/pdf"
          disabled={busy || !datesValid}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void upload(file);
          }}
        />
      </label>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
    </section>
  );
}
