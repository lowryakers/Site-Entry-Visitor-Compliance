// The names on a paper sheet (decision 0110): the sheet itself beside the rows
// read from it, for an owner or admin to check, correct and confirm. Side by
// side on a wide screen (the sheet stays in view while the rows scroll),
// stacked on a phone, the sheet first. What could not be read is blank and
// marked "Couldn't read, check the sheet": nothing is guessed. Nothing is kept
// as a record until the site confirms; a correction later is a new set of
// rows. Confirmed rows are "Scanned paper record (not digitally signed in
// Entrisa)", kept with the sheet, never a visit.
import type { ReadRow, ScannedRow, ScannedRowsConfirm, SheetScan } from '@app/shared';
import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'wouter';
import { useStaffI18n } from '../../i18n/staff.tsx';
import { Button, Notice } from '../../ui/ui.tsx';
import { formatDate } from '../format.ts';
import { Card, PageTitle } from '../parts.tsx';
import { paperSheetsApi } from '../paper-sheets-api.ts';
import { failureReason } from './SetupPage.tsx';

const LINK =
  'flex min-h-(--spacing-touch) items-center self-start font-semibold text-accent underline underline-offset-4';
const FIELD =
  'min-h-(--spacing-touch) w-full min-w-0 rounded-(--radius-control) border bg-paper px-3 text-base';

/** A calendar day ("2025-12-31") in the viewer's language, without moving it a day. */
const day = (language: string, iso: string) => formatDate(language, `${iso}T12:00:00`);

const TEXT_FIELDS = ['visitorName', 'company', 'host', 'timeIn', 'timeOut'] as const;
type TextField = (typeof TEXT_FIELDS)[number];
type Field = 'date' | TextField;
const LABEL = {
  date: 'scan.date',
  visitorName: 'scan.name',
  company: 'scan.company',
  host: 'scan.host',
  timeIn: 'scan.timeIn',
  timeOut: 'scan.timeOut',
} as const satisfies Record<Field, string>;

interface DraftRow {
  key: number;
  values: Record<Field, string>;
  /** Fields the reading could not read: blank, and marked until changed. */
  unclear: Set<Field>;
}

let nextKey = 0;
const blankRow = (date: string): DraftRow => ({
  key: ++nextKey,
  values: { date, visitorName: '', company: '', host: '', timeIn: '', timeOut: '' },
  unclear: new Set(),
});

/** A row as read: unclear fields blank and marked; a one-day sheet's day when none was written. */
function fromReading(row: ReadRow, scan: SheetScan): DraftRow {
  const oneDay = scan.coveredFrom === scan.coveredTo ? scan.coveredFrom : '';
  const draft = blankRow('');
  for (const field of ['date', ...TEXT_FIELDS] as const) {
    const read = row[field];
    if (read.state === 'unclear') draft.unclear.add(field);
    draft.values[field] = read.value ?? (field === 'date' && read.state === 'blank' ? oneDay : '');
  }
  return draft;
}

const fromConfirmed = (row: ScannedRow): DraftRow => ({
  ...blankRow(row.date),
  values: {
    date: row.date,
    visitorName: row.visitorName,
    company: row.company ?? '',
    host: row.host ?? '',
    timeIn: row.timeIn ?? '',
    timeOut: row.timeOut ?? '',
  },
});

export function PaperSheetScanPage({
  sheetId,
  aiReading = false,
}: {
  sheetId: string;
  aiReading?: boolean;
}) {
  const { t, language } = useStaffI18n();
  const [scan, setScan] = useState<SheetScan | null>(null);
  const [gone, setGone] = useState(false);
  /** The rows being checked; null when showing what was confirmed. */
  const [rows, setRows] = useState<DraftRow[] | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [busy, setBusy] = useState<'reading' | 'confirming' | null>(null);
  const [status, setStatus] = useState<{ tone: 'info' | 'warning'; text: string } | null>(null);

  const show = (next: SheetScan) => {
    setScan(next);
    setRows(next.reading ? next.reading.rows.map((r) => fromReading(r, next)) : null);
  };

  useEffect(() => {
    let live = true;
    paperSheetsApi.scan(sheetId).then(
      (s) => {
        if (live) show(s);
      },
      () => {
        if (live) setGone(true);
      },
    );
    return () => {
      live = false;
    };
  }, [sheetId]);

  if (gone)
    return (
      <>
        <Link href="/setup#paper" className={LINK}>
          {t('scan.back')}
        </Link>
        <Notice tone="warning">{t('scan.gone')}</Notice>
      </>
    );
  if (!scan) return <p>{t('common.loading')}</p>;

  const days =
    scan.coveredFrom === scan.coveredTo
      ? day(language, scan.coveredFrom)
      : t('paper.covers', {
          from: day(language, scan.coveredFrom),
          to: day(language, scan.coveredTo),
        });

  const read = async () => {
    setBusy('reading');
    setStatus(null);
    try {
      const result = await paperSheetsApi.read(sheetId);
      if (result.status === 'read') show(await paperSheetsApi.scan(sheetId));
      else setStatus({ tone: 'info', text: t('paper.readManual') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(null);
    }
  };

  const confirm = async (draft: DraftRow[]) => {
    const found: string[] = [];
    draft.forEach((r, i) => {
      const n = i + 1;
      const d = r.values.date;
      if (!d || d < scan.coveredFrom || d > scan.coveredTo) found.push(t('scan.needDate', { n }));
      if (!r.values.visitorName.trim()) found.push(t('scan.needName', { n }));
    });
    setProblems(found);
    if (found.length) return;
    setBusy('confirming');
    setStatus(null);
    const body: ScannedRowsConfirm = {
      ...(scan.reading ? { readingId: scan.reading.id } : {}),
      rows: draft.map((r) => ({ ...r.values })),
    };
    try {
      show(await paperSheetsApi.confirm(sheetId, body));
      setStatus({ tone: 'info', text: t('scan.confirmed') });
    } catch (err) {
      setStatus({ tone: 'warning', text: t('setup.saveFailed', { reason: failureReason(err) }) });
    } finally {
      setBusy(null);
    }
  };

  return (
    <>
      <Link href="/setup#paper" className={LINK}>
        {t('scan.back')}
      </Link>
      <PageTitle title={t('scan.title')}>
        <p className="text-ink-muted">{t('scan.covers', { days })}</p>
      </PageTitle>
      {status && <Notice tone={status.tone}>{status.text}</Notice>}
      <div className="flex flex-col gap-4 sm:gap-6 lg:grid lg:grid-cols-2 lg:items-start">
        <Sheet scan={scan} />
        {rows ? (
          <RowsEditor
            scan={scan}
            rows={rows}
            onChange={setRows}
            problems={problems}
            busy={busy === 'confirming'}
            onConfirm={(r) => void confirm(r)}
            onCancel={
              scan.reading
                ? undefined
                : () => {
                    setRows(null);
                    setProblems([]);
                  }
            }
          />
        ) : (
          <Confirmed
            scan={scan}
            aiReading={aiReading}
            reading={busy === 'reading'}
            onRead={() => void read()}
            onEdit={() => {
              setStatus(null);
              setRows(
                scan.confirmed
                  ? scan.confirmed.rows.map(fromConfirmed)
                  : [blankRow(scan.coveredFrom === scan.coveredTo ? scan.coveredFrom : '')],
              );
            }}
          />
        )}
      </div>
    </>
  );
}

/** The sheet itself: the photo, or the PDF where the browser shows one, and a full-size link. */
function Sheet({ scan }: { scan: SheetScan }) {
  const { t } = useStaffI18n();
  const id = useId();
  const url = paperSheetsApi.viewUrl(scan.sheetId);
  return (
    <Card labelledBy={`${id}-title`} className="lg:sticky lg:top-4">
      <h2 id={`${id}-title`} className="text-xl">
        {t('scan.sheet')}
      </h2>
      {scan.contentType === 'application/pdf' ? (
        <object
          data={url}
          type="application/pdf"
          aria-label={t('scan.sheet')}
          className="h-[70vh] w-full rounded-(--radius-control) border border-line"
        >
          <p className="p-3 text-ink-muted">{t('scan.pdfNote')}</p>
        </object>
      ) : (
        <div className="max-h-[75vh] overflow-auto rounded-(--radius-control) border border-line">
          <img src={url} alt={t('scan.sheetAlt')} className="block h-auto w-full" />
        </div>
      )}
      <a href={url} target="_blank" rel="noreferrer" className={LINK}>
        {t('scan.openSheet')}
      </a>
    </Card>
  );
}

function RowsEditor({
  scan,
  rows,
  onChange,
  problems,
  busy,
  onConfirm,
  onCancel,
}: {
  scan: SheetScan;
  rows: DraftRow[];
  onChange: (rows: DraftRow[]) => void;
  problems: string[];
  busy: boolean;
  onConfirm: (rows: DraftRow[]) => void;
  onCancel: (() => void) | undefined;
}) {
  const { t } = useStaffI18n();
  const id = useId();
  const added = useRef<number | null>(null);
  useEffect(() => {
    // A row just added: its first field takes the focus.
    if (added.current === null) return;
    document.getElementById(`${id}-${String(added.current)}-visitorName`)?.focus();
    added.current = null;
  });

  const change = (key: number, field: Field, value: string) => {
    onChange(
      rows.map((r) => {
        if (r.key !== key) return r;
        const unclear = new Set(r.unclear);
        unclear.delete(field);
        return { ...r, values: { ...r.values, [field]: value }, unclear };
      }),
    );
  };

  return (
    <Card labelledBy={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl">
        {t('scan.rows')}
      </h2>
      <Notice tone="setup">{t('scan.check')}</Notice>
      <p className="text-sm font-medium">{t('scan.label')}</p>
      {rows.length === 0 && <p className="text-ink-muted">{t('scan.noRows')}</p>}
      <ol className="flex flex-col gap-4">
        {rows.map((row, i) => {
          const n = i + 1;
          const fieldId = (f: Field) => `${id}-${String(row.key)}-${f}`;
          const input = (f: Field) => {
            const unclear = row.unclear.has(f);
            return (
              <div key={f} className="flex min-w-0 flex-col gap-1.5">
                <label htmlFor={fieldId(f)} className="text-sm font-medium">
                  {t(LABEL[f])}
                </label>
                <input
                  id={fieldId(f)}
                  type={f === 'date' ? 'date' : 'text'}
                  value={row.values[f]}
                  {...(f === 'date' ? { min: scan.coveredFrom, max: scan.coveredTo } : {})}
                  {...(unclear ? { 'aria-describedby': `${fieldId(f)}-unclear` } : {})}
                  autoComplete="off"
                  onChange={(e) => {
                    change(row.key, f, e.target.value);
                  }}
                  className={`${FIELD} ${unclear ? 'border-2 border-notice-line bg-notice' : 'border-field'}`}
                />
                {unclear && (
                  <p id={`${fieldId(f)}-unclear`} className="text-sm font-semibold text-ink">
                    <span aria-hidden="true">⚠ </span>
                    {t('scan.unclear')}
                  </p>
                )}
              </div>
            );
          };
          return (
            <li key={row.key}>
              <fieldset className="flex flex-col gap-3 rounded-(--radius-control) border border-line p-3">
                <legend className="px-1 font-semibold">{t('scan.row', { n })}</legend>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  {input('date')}
                  {input('visitorName')}
                  {input('company')}
                  {input('host')}
                  {input('timeIn')}
                  {input('timeOut')}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    onChange(rows.filter((r) => r.key !== row.key));
                  }}
                  className="min-h-(--spacing-touch) self-start rounded-(--radius-control) border border-field bg-paper px-4 font-semibold text-danger hover:bg-surface"
                >
                  {t('scan.remove', { n })}
                </button>
              </fieldset>
            </li>
          );
        })}
      </ol>
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="sm:w-auto">
          <Button
            variant="secondary"
            onClick={() => {
              const row = blankRow(scan.coveredFrom === scan.coveredTo ? scan.coveredFrom : '');
              added.current = row.key;
              onChange([...rows, row]);
            }}
          >
            {t('scan.addRow')}
          </Button>
        </div>
      </div>
      {problems.length > 0 && (
        <ul role="alert" className="flex flex-col gap-1 text-sm font-medium text-danger">
          {problems.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-col gap-3 sm:flex-row">
        <div className="sm:w-auto">
          <Button
            disabled={busy}
            onClick={() => {
              onConfirm(rows);
            }}
          >
            {busy ? t('scan.confirming') : t('scan.confirm')}
          </Button>
        </div>
        {onCancel && (
          <div className="sm:w-auto">
            <Button variant="secondary" onClick={onCancel}>
              {t('scan.cancel')}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

/** What was confirmed, labelled for what it is; or, before anything was, how to start. */
function Confirmed({
  scan,
  aiReading,
  reading,
  onRead,
  onEdit,
}: {
  scan: SheetScan;
  aiReading: boolean;
  reading: boolean;
  onRead: () => void;
  onEdit: () => void;
}) {
  const { t, language } = useStaffI18n();
  const id = useId();
  const confirmed = scan.confirmed;
  return (
    <Card labelledBy={`${id}-title`}>
      <h2 id={`${id}-title`} className="text-xl">
        {t('scan.rows')}
      </h2>
      {confirmed ? (
        <>
          <p className="font-semibold">{t('scan.label')}</p>
          <p className="text-sm text-ink-muted">{t('scan.labelNote')}</p>
          <p className="text-sm text-ink-muted">
            {t('scan.confirmedBy', {
              date: formatDate(language, confirmed.confirmedAt),
              name: confirmed.confirmedBy,
            })}
          </p>
          {confirmed.rows.length === 0 ? (
            <p className="text-ink-muted">{t('scan.noRows')}</p>
          ) : (
            <ul
              aria-label={t('scan.listLabel')}
              className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line"
            >
              {confirmed.rows.map((r) => (
                <li key={r.id} className="flex min-w-0 flex-col gap-0.5 px-4 py-3">
                  <span className="font-semibold break-words">{r.visitorName}</span>
                  <span className="text-sm break-words text-ink-muted">
                    {[
                      day(language, r.date),
                      r.company,
                      r.host && `${t('scan.host')}: ${r.host}`,
                      (r.timeIn || r.timeOut) && `${r.timeIn ?? '—'} – ${r.timeOut ?? '—'}`,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <div className="sm:w-auto sm:self-start">
            <Button variant="secondary" onClick={onEdit}>
              {t('scan.change')}
            </Button>
          </div>
        </>
      ) : (
        <>
          <p className="text-ink-muted">{t('scan.none')}</p>
          <div className="flex flex-col gap-3 sm:flex-row">
            {aiReading && (
              <div className="sm:w-auto">
                <Button disabled={reading} onClick={onRead}>
                  {reading ? t('paper.reading') : t('paper.read')}
                </Button>
              </div>
            )}
            <div className="sm:w-auto">
              <Button variant="secondary" onClick={onEdit}>
                {t('scan.typeRows')}
              </Button>
            </div>
          </div>
        </>
      )}
    </Card>
  );
}
