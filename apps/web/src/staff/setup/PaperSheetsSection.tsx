// A paper day turned into a record (decision 0087): after a day people signed
// in on the paper sheet (decision 0072), an owner or admin adds a photo or PDF
// of it, the days it covers (today unless changed) and, if they like, the
// names on it. It is kept as a paper backup with a fingerprint, listed in the
// audit packet apart from signed visits, and never counted as a visit.
//
// With AI reading on (decision 0110), each sheet offers "Read the names on
// this sheet": the rows read open beside the sheet for the owner to check and
// confirm (PaperSheetScanPage). Confirmed rows are found by the search here,
// and nowhere else.
import type { PaperSheet, ScannedRowMatch, UploadMode } from '@app/shared';
import {
  PAPER_SHEET_MAX_DAYS,
  PAPER_SHEET_MAX_NAMES,
  paperSheetNames,
} from '@app/shared/paper-sheet-rules';
import { useEffect, useId, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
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

/**
 * A picked file, told apart from another without reading it. Not by its date:
 * a phone's photo library gives the same photo a new one each time it is picked.
 */
const fileOf = (file: File) => `${file.name}\u0000${file.type}\u0000${String(file.size)}`;

/** onLoaded: called once the list has arrived (or failed), so the page knows its height. */
export function PaperSheetsSection({
  uploads,
  aiReading = false,
  onLoaded,
}: {
  uploads: UploadMode;
  /** Reading the names with AI is on (decision 0110); off, nothing of it shows. */
  aiReading?: boolean;
  onLoaded?: () => void;
}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [, navigate] = useLocation();
  const [reading, setReading] = useState<string | null>(null);
  const [sheets, setSheets] = useState<PaperSheet[] | null>(null);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [names, setNames] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);
  // The id made when a file was picked, kept until that sheet is on record: a
  // sheet can never be removed (decision 0087), so after "save failed",
  // picking the same file again resends it with the same id and the server
  // answers with the sheet if the first send was recorded (decision 0126).
  const pending = useRef<{ file: string; clientId: string } | null>(null);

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
    const picked = fileOf(file);
    if (pending.current?.file !== picked)
      pending.current = { file: picked, clientId: crypto.randomUUID() };
    const details = {
      filename: file.name,
      coveredFrom: from,
      coveredTo: to,
      names: typed,
      clientId: pending.current.clientId,
    };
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
        list = (await paperSheetsApi.add({ ...details, uploadId: sending.state.uploadId })).sheets;
      } else {
        const { prepareDocument } = await import('../../ui/document-file.ts');
        const prepared = await prepareDocument(file);
        if ('error' in prepared) {
          setStatus({ tone: 'warning', text: t(`paper.${prepared.error}`) });
          return;
        }
        list = (await paperSheetsApi.add({ ...details, data: await base64Of(prepared.blob) }))
          .sheets;
      }
      pending.current = null;
      setSheets(list);
      setNames('');
      setStatus({ tone: 'info', text: t('paper.added') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(false);
    }
  };

  const scanPath = (sheetId: string) => `/setup/paper-sheets/${encodeURIComponent(sheetId)}`;
  const read = async (sheetId: string) => {
    setReading(sheetId);
    setStatus(null);
    try {
      const result = await paperSheetsApi.read(sheetId);
      if (result.status === 'read') {
        navigate(scanPath(sheetId));
        return;
      }
      // Failed, slow, or not read for any reason: the sheet stays as it is.
      setStatus({ tone: 'info', text: t('paper.readManual') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setReading(null);
    }
  };
  const anyScanned = sheets?.some((s) => s.scannedRows !== null && s.scannedRows > 0) ?? false;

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
              <SheetScanActions
                sheet={s}
                aiReading={aiReading}
                reading={reading === s.id}
                anyReading={reading !== null}
                href={scanPath(s.id)}
                onRead={() => void read(s.id)}
              />
            </li>
          ))}
        </ul>
      )}

      {anyScanned && <ScannedSearch scanPath={scanPath} />}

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

const ACTION_LINK =
  'inline-flex min-h-(--spacing-touch) items-center self-start text-sm font-semibold text-accent underline underline-offset-4';

/** A sheet's rows: confirmed, waiting to be checked, or offered to be read. */
function SheetScanActions({
  sheet,
  aiReading,
  reading,
  anyReading,
  href,
  onRead,
}: {
  sheet: PaperSheet;
  aiReading: boolean;
  reading: boolean;
  anyReading: boolean;
  href: string;
  onRead: () => void;
}) {
  const { t } = useStaffI18n();
  if (sheet.scannedRows !== null)
    return (
      <span className="flex flex-wrap items-center gap-x-3">
        <span className="text-sm">
          {sheet.scannedRows === 1
            ? t('paper.scannedOne')
            : t('paper.scannedMany', { n: sheet.scannedRows })}
        </span>
        <Link href={href} className={ACTION_LINK}>
          {sheet.readingWaiting ? t('paper.readWaiting') : t('paper.seeRows')}
        </Link>
      </span>
    );
  if (sheet.readingWaiting)
    return (
      <Link href={href} className={ACTION_LINK}>
        {t('paper.readWaiting')}
      </Link>
    );
  if (!aiReading) return null;
  return (
    <button
      type="button"
      disabled={anyReading}
      onClick={onRead}
      className="mt-1 min-h-(--spacing-touch) self-start rounded-(--radius-control) border border-field bg-paper px-4 text-sm font-semibold text-ink enabled:hover:bg-surface disabled:cursor-not-allowed disabled:text-ink-muted"
    >
      {reading ? t('paper.reading') : t('paper.read')}
    </button>
  );
}

/** The search inside Paper sheets: confirmed rows only, never visits (decision 0110). */
function ScannedSearch({ scanPath }: { scanPath: (sheetId: string) => string }) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const [q, setQ] = useState('');
  const [found, setFound] = useState<ScannedRowMatch[] | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const search = async () => {
    const text = q.trim();
    if (text.length < 2) {
      setProblem(t('paper.searchShort'));
      setFound(null);
      return;
    }
    setProblem(null);
    try {
      setFound(await paperSheetsApi.search(text));
    } catch (err) {
      setProblem(t('setup.saveFailed', { reason: failureReason(err) }));
    }
  };

  return (
    <form
      role="search"
      aria-labelledby={`${id}-label`}
      className="flex flex-col gap-1.5"
      onSubmit={(e) => {
        e.preventDefault();
        void search();
      }}
    >
      <label id={`${id}-label`} htmlFor={`${id}-q`} className="text-sm font-medium">
        {t('paper.searchLabel')}
      </label>
      <p id={`${id}-hint`} className="text-sm text-ink-muted">
        {t('paper.searchHint')}
      </p>
      <div className="flex min-w-0 gap-2">
        <input
          id={`${id}-q`}
          type="search"
          value={q}
          aria-describedby={`${id}-hint`}
          autoComplete="off"
          onChange={(e) => {
            setQ(e.target.value);
          }}
          className={FIELD}
        />
        <button
          type="submit"
          className="min-h-(--spacing-touch) shrink-0 rounded-(--radius-control) bg-accent px-4 font-semibold text-accent-ink hover:bg-accent-strong"
        >
          {t('paper.searchButton')}
        </button>
      </div>
      {problem && (
        <p role="alert" className="text-sm font-medium text-danger">
          {problem}
        </p>
      )}
      <div aria-live="polite">
        {found !== null &&
          (found.length === 0 ? (
            <p className="text-ink-muted">{t('paper.searchNone')}</p>
          ) : (
            <ul
              aria-label={t('paper.searchResults')}
              className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line"
            >
              {found.map((m) => (
                <li key={m.row.id} className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
                  <span className="font-semibold break-words">{m.row.visitorName}</span>
                  <span className="text-sm break-words text-ink-muted">
                    {[day(language, m.row.date), m.row.company, m.row.host]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                  <span className="text-sm text-ink-muted">{t('scan.label')}</span>
                  <Link href={scanPath(m.sheetId)} className={ACTION_LINK}>
                    {t('paper.seeRows')}
                  </Link>
                </li>
              ))}
            </ul>
          ))}
      </div>
    </form>
  );
}
