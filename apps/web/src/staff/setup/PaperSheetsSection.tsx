// A paper day turned into a record (decision 0087): after a day people signed
// in on the paper sheet (decision 0072), an owner or admin adds a photo or PDF
// of it, the days it covers (today unless changed) and, if they like, the
// names on it. It is kept as a paper backup with a fingerprint, listed in the
// audit packet apart from signed visits, and never counted as a visit.
import type { PaperSheet, UploadMode } from '@app/shared';
import {
  PAPER_SHEET_MAX_DAYS,
  PAPER_SHEET_MAX_NAMES,
  paperSheetNames,
} from '@app/shared/paper-sheet-rules';
import { useEffect, useId, useState } from 'react';
import { useStaffI18n } from '../../i18n/staff.tsx';
import type { UploadSource } from '../../ui/direct-upload.ts';
import { Notice } from '../../ui/ui.tsx';
import { formatDate } from '../format.ts';
import { paperSheetsApi } from '../paper-sheets-api.ts';
import { failureReason } from './SetupPage.tsx';

const FIELD =
  'min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border border-field bg-paper px-3 text-base';

/** A calendar day ("2025-12-31") in the viewer's language, without moving it a day. */
const day = (language: string, iso: string) => formatDate(language, `${iso}T12:00:00`);

/** Today on this phone, as a date field holds it. */
const today = () => new Intl.DateTimeFormat('en-CA').format(new Date());

const daysCovered = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86_400_000) + 1;

/** The file's bytes as base64, for a site with no bucket (the file goes inside the request). */
const base64Of = (blob: Blob) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const url = typeof reader.result === 'string' ? reader.result : '';
      resolve(url.split(',')[1] ?? '');
    };
    reader.onerror = () => {
      reject(new Error('unreadable'));
    };
    reader.readAsDataURL(blob);
  });

/** onLoaded: called once the list has arrived (or failed), so the page knows its height. */
export function PaperSheetsSection({
  uploads,
  onLoaded,
}: {
  uploads: UploadMode;
  onLoaded?: () => void;
}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [sheets, setSheets] = useState<PaperSheet[] | null>(null);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [names, setNames] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);

  useEffect(() => {
    let live = true;
    paperSheetsApi
      .list()
      .then(
        (list) => {
          if (live) setSheets(list);
        },
        (err: unknown) => {
          if (live) {
            setSheets([]);
            setStatus({
              tone: 'warning',
              text: t('setup.saveFailed', { reason: failureReason(err) }),
            });
          }
        },
      )
      .finally(() => onLoaded?.());
    return () => {
      live = false;
    };
    // Loaded once, when Setup opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const typed = paperSheetNames(names);
  const datesProblem =
    from === '' || to === '' || from > to
      ? t('paper.datesInvalid')
      : to > today()
        ? t('paper.datesFuture')
        : daysCovered(from, to) > PAPER_SHEET_MAX_DAYS
          ? t('paper.datesTooLong', { days: PAPER_SHEET_MAX_DAYS })
          : null;
  const namesProblem =
    typed.length > PAPER_SHEET_MAX_NAMES
      ? t('paper.namesTooMany', { max: PAPER_SHEET_MAX_NAMES })
      : null;
  const ready = !busy && datesProblem === null && namesProblem === null;

  const add = async (file: File) => {
    setBusy(true);
    setStatus(null);
    const details = { filename: file.name, coveredFrom: from, coveredTo: to, names: typed };
    try {
      let list: PaperSheet[];
      if (uploads === 'direct') {
        // Straight to the bucket (decision 0058), shrunk and hashed in the browser;
        // the server keeps its own SHA-256 of the copy it checked.
        const { startUpload } = await import('../../ui/direct-upload.ts');
        const sending = await startUpload(file);
        const source: UploadSource = {
          issue: (f) => paperSheetsApi.upload({ filename: file.name, ...f }),
          reissue: () => Promise.reject(new Error('expired')),
        };
        sending.ensure(file.name, source);
        const prepared = await sending.ready();
        if (prepared.error === 'tooLarge' || prepared.error === 'unreadable') {
          setStatus({ tone: 'warning', text: t(`paper.${prepared.error}`) });
          return;
        }
        if (!(await sending.saved(5 * 60_000)) || !sending.state.uploadId) {
          setStatus({ tone: 'warning', text: t('documents.addFailed') });
          return;
        }
        list = await paperSheetsApi.add({ ...details, uploadId: sending.state.uploadId });
      } else {
        const { prepareDocument } = await import('../../ui/document-file.ts');
        const prepared = await prepareDocument(file);
        if ('error' in prepared) {
          setStatus({ tone: 'warning', text: t(`paper.${prepared.error}`) });
          return;
        }
        list = await paperSheetsApi.add({ ...details, data: await base64Of(prepared.blob) });
      }
      setSheets(list);
      setNames('');
      setStatus({ tone: 'info', text: t('paper.added') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="flex flex-col gap-3" aria-labelledby={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl">
        {t('paper.title')}
      </h2>
      <p className="text-ink-muted">{t('paper.hint')}</p>
      {/* The blank sheet itself (decision 0072), the one people photograph here. */}
      <a
        href="/api/staff/paper-sheet.pdf"
        target="_blank"
        rel="noopener"
        className="inline-flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4"
      >
        {t('paper.print')}
      </a>

      {sheets === null ? (
        <p>{t('common.loading')}</p>
      ) : sheets.length === 0 ? (
        <p className="rounded-(--radius-control) border border-dashed border-line p-4 text-ink-muted">
          {t('paper.empty')}
        </p>
      ) : (
        <ul
          aria-label={t('paper.listLabel')}
          className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line"
        >
          {sheets.map((s) => (
            <li key={s.id} className="flex flex-col gap-0.5 px-4 py-3">
              <span className="font-semibold">
                {s.coveredFrom === s.coveredTo
                  ? day(language, s.coveredFrom)
                  : t('paper.covers', {
                      from: day(language, s.coveredFrom),
                      to: day(language, s.coveredTo),
                    })}
              </span>
              <span className="text-sm text-ink-muted">
                {t('paper.by', { date: formatDate(language, s.uploadedAt), name: s.uploadedBy })}
              </span>
              <span className="text-sm text-ink-muted">
                {s.names.length ? t('paper.names', { n: s.names.length }) : t('paper.noNames')}
              </span>
              <a
                href={paperSheetsApi.fileUrl(s.id)}
                download={s.filename}
                aria-label={t('paper.download', { name: s.filename })}
                className="inline-flex min-h-(--spacing-touch) items-center self-start text-sm font-semibold break-all text-accent underline underline-offset-4"
              >
                {s.filename}
              </a>
            </li>
          ))}
        </ul>
      )}

      <fieldset className="flex flex-col gap-2">
        <legend className="mb-1 text-sm font-medium">{t('paper.dates')}</legend>
        <div className="grid grid-cols-2 gap-3">
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-from`} className="text-sm">
              {t('paper.from')}
            </label>
            <input
              id={`${id}-from`}
              type="date"
              value={from}
              max={today()}
              onChange={(e) => {
                setFrom(e.target.value);
                if (to < e.target.value) setTo(e.target.value);
              }}
              className={FIELD}
            />
          </div>
          <div className="flex min-w-0 flex-col gap-1.5">
            <label htmlFor={`${id}-to`} className="text-sm">
              {t('paper.to')}
            </label>
            <input
              id={`${id}-to`}
              type="date"
              value={to}
              max={today()}
              onChange={(e) => {
                setTo(e.target.value);
              }}
              className={FIELD}
            />
          </div>
        </div>
        {datesProblem && (
          <p role="alert" className="text-sm font-medium text-danger">
            {datesProblem}
          </p>
        )}
      </fieldset>

      <div className="flex min-w-0 flex-col gap-1.5">
        <label htmlFor={`${id}-names`} className="text-sm font-medium">
          {t('paper.namesLabel')}
        </label>
        <p id={`${id}-names-hint`} className="text-sm text-ink-muted">
          {t('paper.namesHint')}
        </p>
        <textarea
          id={`${id}-names`}
          value={names}
          rows={3}
          aria-describedby={`${id}-names-hint`}
          onChange={(e) => {
            setNames(e.target.value);
          }}
          className="w-full min-w-0 rounded-(--radius-control) border border-field bg-paper p-3 text-base"
        />
        {namesProblem && (
          <p role="alert" className="text-sm font-medium text-danger">
            {namesProblem}
          </p>
        )}
      </div>

      <p className="text-sm text-ink-muted">{t('paper.stays')}</p>
      <label
        htmlFor={`${id}-file`}
        aria-disabled={!ready}
        className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-center self-start rounded-(--radius-control) bg-accent px-5 font-semibold text-accent-ink hover:bg-accent-strong has-focus-visible:outline-3 has-focus-visible:outline-offset-2 has-focus-visible:outline-ink aria-disabled:cursor-not-allowed aria-disabled:opacity-60"
      >
        {busy ? t('paper.adding') : t('paper.add')}
        <input
          id={`${id}-file`}
          type="file"
          accept="image/jpeg,image/png,image/webp,application/pdf"
          disabled={!ready}
          className="sr-only"
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = '';
            if (file) void add(file);
          }}
        />
      </label>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
    </section>
  );
}
