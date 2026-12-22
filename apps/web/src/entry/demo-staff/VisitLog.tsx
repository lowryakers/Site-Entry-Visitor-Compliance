// The visit log, as staff/VisitLogPage.tsx lays it out: the auditor's records
// first, then search, a date and the fixed views, over made-up rows filtered in
// this page. Like the real log (decision 0021) it shows who, when, how the
// visit ended and certificate status, and never a screening answer; a refused
// sign-in is "Not let in", never why. Nothing is downloaded, made or sent.
import type { EntryConfig } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useState, type Dispatch, type SetStateAction } from 'react';
import { useDemoI18n } from '../../i18n/demo.tsx';
import { TextField } from '../../ui/ui.tsx';
import {
  SAMPLE_PAST,
  SAMPLE_PEOPLE,
  SAMPLE_REFUSED,
  daysFrom,
  type Certificate,
  type Ended,
  type Person,
  type PersonType,
} from './data.ts';
import {
  Badge,
  CARD,
  FIELD,
  OUTLINE,
  PageTitle,
  formatDateTime,
  localDay,
  useSampleNote,
  type T,
} from './parts.tsx';

export const SHOWS = ['all', 'documents', 'refused', 'on-site', 'week'] as const;
export type Show = (typeof SHOWS)[number];
export interface LogFilter {
  q: string;
  /** YYYY-MM-DD, or empty. */
  from: string;
  show: Show;
}

const SHOW_LABEL = {
  all: 'demoStaff.log.view.all',
  documents: 'demoStaff.log.view.documents',
  refused: 'demoStaff.log.view.refused',
  'on-site': 'demoStaff.log.view.onSite',
  week: 'demoStaff.log.view.week',
} as const;

/** One row of the log: a visit, on site still or ended. */
interface Row {
  id: string;
  name: string;
  type: PersonType;
  company: string;
  host: string | null;
  email: string;
  certificate: Certificate;
  signedIn: Date;
  signedOut: Date | null;
  /** null while on site. */
  ended: Ended | { by: 'staff' } | null;
}

/** Midnight at the start of this week (Monday), on this device. */
function startOfWeek(now: number) {
  const d = new Date(now);
  const daysSinceMonday = (d.getDay() + 6) % 7;
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - daysSinceMonday);
}

/** Today's sample people, signed out by staff once the desk signs them out, then the past. */
function rows(people: readonly Person[], now: number): Row[] {
  const here = new Set(people.map((p) => p.id));
  const today: Row[] = SAMPLE_PEOPLE.map((p) => ({
    ...p,
    signedIn: new Date(now - p.ago * 60_000),
    signedOut: here.has(p.id) ? null : new Date(now),
    ended: here.has(p.id) ? null : { by: 'staff' },
  }));
  const past: Row[] = SAMPLE_PAST.map((v) => ({
    ...v,
    signedIn: daysFrom(now, -v.daysAgo, v.in),
    signedOut: daysFrom(now, -v.daysAgo, v.out),
  }));
  return [...today, ...past].sort((a, b) => b.signedIn.getTime() - a.signedIn.getTime());
}

/** How a visit ended, in the real log's words. An automatic close is never a departure time. */
function status(t: T, row: Row) {
  const e = row.ended;
  if (!e) return t('demoStaff.status.onSite');
  if (e.by === 'self') return t('demoStaff.status.self');
  if (e.by === 'host') return t('demoStaff.status.host', { name: e.name });
  if (e.by === 'auto') return t('demoStaff.status.auto');
  return t('demoStaff.status.hostUnknown');
}

const flag = (t: T, c: Certificate) =>
  c === 'missing'
    ? t('demoStaff.documents.flag.missing')
    : c === 'expired'
      ? t('demoStaff.documents.flag.expired')
      : null;

export function VisitLog({
  config,
  people,
  now,
  filter,
  setFilter,
}: {
  config: EntryConfig;
  people: readonly Person[];
  now: number;
  filter: LogFilter;
  setFilter: Dispatch<SetStateAction<LogFilter>>;
}) {
  const { t, language } = useDemoI18n();
  const all = rows(people, now);
  const q = filter.q.trim().toLowerCase();
  const typed = filter.from ? new Date(`${filter.from}T00:00:00`) : null;
  const week = filter.show === 'week' ? startOfWeek(now) : null;
  const since = typed && week ? (typed > week ? typed : week) : (typed ?? week);
  const matches = (text: (string | null)[]) => !q || text.some((s) => s?.toLowerCase().includes(q));
  const visits = all.filter(
    (r) =>
      matches([r.name, r.company, r.host, r.email]) &&
      (!since || r.signedIn >= since) &&
      (filter.show !== 'documents' || r.certificate === 'missing' || r.certificate === 'expired') &&
      (filter.show !== 'on-site' || r.ended === null),
  );
  const refused = SAMPLE_REFUSED.map((r) => ({
    ...r,
    when: daysFrom(now, -r.daysAgo, r.at),
  })).filter((r) => matches([r.name]) && (!since || r.when >= since));
  const shown = filter.show === 'refused' ? refused.length : visits.length;
  const typeName = (type: PersonType) => t(`demoTab.type.${type}`);

  return (
    <>
      <PageTitle title={t('demoStaff.log.title')} />
      <ExportPanel config={config} rows={all.filter((r) => r.ended !== null)} />
      <div className="grid gap-3 sm:grid-cols-[1fr_auto]">
        <TextField
          label={t('demoStaff.log.search')}
          value={filter.q}
          onChange={(value) => {
            setFilter((f) => ({ ...f, q: value }));
          }}
          maxLength={100}
          autoComplete="off"
        />
        <div className="flex flex-col gap-1.5">
          <label htmlFor="demo-log-from" className="text-sm font-medium">
            {t('demoStaff.log.from')}
          </label>
          <input
            id="demo-log-from"
            type="date"
            value={filter.from}
            onChange={(e) => {
              setFilter((f) => ({ ...f, from: e.target.value }));
            }}
            className={FIELD}
          />
        </div>
      </div>
      <div role="group" aria-labelledby="demo-log-views" className="flex flex-col gap-1.5">
        <span id="demo-log-views" className="text-sm font-medium">
          {t('demoStaff.log.views')}
        </span>
        <div className="flex flex-wrap gap-2">
          {SHOWS.map((v) => (
            <button
              key={v}
              type="button"
              aria-pressed={filter.show === v}
              onClick={() => {
                setFilter((f) => ({ ...f, show: v }));
              }}
              className="min-h-(--spacing-touch) max-w-full rounded-(--radius-control) border border-field bg-paper px-4 text-base font-medium [overflow-wrap:anywhere] hover:bg-surface active:bg-line aria-pressed:border-2 aria-pressed:border-accent aria-pressed:bg-accent/5 aria-pressed:font-semibold"
            >
              {t(SHOW_LABEL[v])}
            </button>
          ))}
        </div>
      </div>
      {filter.show === 'refused' && (
        <p className="text-sm text-ink-muted">{t('demoStaff.log.refused.note')}</p>
      )}
      {shown === 0 && (
        <div className="flex flex-col items-start gap-3 rounded-(--radius-card) border border-line bg-paper p-6 sm:p-8">
          <p className="text-lg">
            {t(filter.show === 'refused' ? 'demoStaff.log.refused.empty' : 'demoStaff.log.empty')}
          </p>
          <button
            type="button"
            onClick={() => {
              setFilter({ q: '', from: '', show: 'all' });
            }}
            className={OUTLINE}
          >
            {t('demoStaff.log.clear')}
          </button>
        </div>
      )}
      {filter.show !== 'refused' && visits.length > 0 && (
        <ul
          data-testid="demo-log-rows"
          className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper shadow-xs"
        >
          {visits.map((r) => (
            <li
              key={r.id}
              className="flex min-w-0 flex-col gap-0.5 px-4 py-3 [overflow-wrap:anywhere] sm:px-6"
            >
              <span className="font-semibold">{r.name}</span>
              <span className="text-sm text-ink-muted tabular-nums">
                {[typeName(r.type), r.company, formatDateTime(language, r.signedIn)].join(' · ')}
              </span>
              {r.host && (
                <span className="text-sm text-ink-muted">
                  {t('demoStaff.visit.host')}: {r.host}
                </span>
              )}
              <span className="text-sm text-ink-muted tabular-nums">{status(t, r)}</span>
              {flag(t, r.certificate) && (
                <span className="text-sm font-semibold text-danger">{flag(t, r.certificate)}</span>
              )}
              {r.certificate === 'current' && (
                <span className="flex flex-wrap gap-1 pt-1">
                  <Badge>{t('demoStaff.documents.flag.current')}</Badge>
                </span>
              )}
            </li>
          ))}
        </ul>
      )}
      {filter.show === 'refused' && refused.length > 0 && (
        <ul
          data-testid="demo-log-rows"
          className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper shadow-xs"
        >
          {refused.map((r) => (
            <li
              key={r.id}
              className="flex min-w-0 flex-col gap-0.5 px-4 py-3 [overflow-wrap:anywhere] sm:px-6"
            >
              <span className="font-semibold">{r.name}</span>
              <span className="text-sm text-ink-muted tabular-nums">
                {[typeName(r.type), formatDateTime(language, r.when)].join(' · ')}
              </span>
              <span className="text-sm text-ink-muted">{t('demoStaff.log.refused.status')}</span>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

const DOWNLOAD =
  'flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) px-4 text-center font-semibold';

/**
 * "Records for an auditor" and "Share with an auditor", as the real card. Each
 * button shows what it would do; the packet shows a short sample of its pages.
 */
function ExportPanel({ config, rows: ended }: { config: EntryConfig; rows: Row[] }) {
  const { t, language } = useDemoI18n();
  const [to, setTo] = useState(() => localDay(new Date()));
  const [from, setFrom] = useState(() => localDay(new Date(Date.now() - 364 * 86_400_000)));
  const [packet, setPacket] = useState(false);
  const download = useSampleNote();
  const share = useSampleNote();
  const [until, setUntil] = useState(() => localDay(new Date(Date.now() + 7 * 86_400_000)));
  const agreementOf = (type: PersonType) => {
    const first = config.visitorTypes.find((v) => v.key === type)?.agreements[0];
    return first ? localize(first.title, language) : null;
  };
  return (
    <section aria-labelledby="demo-export-title" className={CARD}>
      <h2 id="demo-export-title" className="text-lg font-semibold">
        {t('demoStaff.export.title')}
      </h2>
      <p className="text-sm text-ink-muted">{t('demoStaff.export.intro')}</p>
      <div className="grid grid-cols-2 gap-3">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="demo-export-from" className="text-sm font-medium">
            {t('demoStaff.export.from')}
          </label>
          <input
            id="demo-export-from"
            type="date"
            value={from}
            onChange={(e) => {
              setFrom(e.target.value);
            }}
            className={FIELD}
          />
        </div>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="demo-export-to" className="text-sm font-medium">
            {t('demoStaff.export.to')}
          </label>
          <input
            id="demo-export-to"
            type="date"
            value={to}
            onChange={(e) => {
              setTo(e.target.value);
            }}
            className={FIELD}
          />
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <button
          type="button"
          aria-expanded={packet}
          aria-controls="demo-packet"
          onClick={() => {
            setPacket(!packet);
            download.show(t('demoStaff.x.downloadNote'));
          }}
          className={`${DOWNLOAD} bg-accent text-accent-ink hover:bg-accent-strong`}
        >
          {t('demoStaff.export.pdf')}
        </button>
        <button
          type="button"
          onClick={() => {
            download.show(t('demoStaff.x.downloadNote'));
          }}
          className={`${DOWNLOAD} border border-line bg-paper hover:bg-surface active:bg-line`}
        >
          {t('demoStaff.export.csv')}
        </button>
        <button
          type="button"
          onClick={() => {
            download.show(t('demoStaff.x.downloadNote'));
          }}
          className={`${DOWNLOAD} border border-line bg-paper hover:bg-surface active:bg-line sm:col-span-2`}
        >
          {t('demoStaff.export.rollCalls')}
        </button>
      </div>
      {download.line}
      {packet && (
        // A few of the packet's entries: who, when, how it ended, what was
        // signed and the certificate. Never a screening answer (decision 0021).
        <div
          id="demo-packet"
          data-testid="demo-packet"
          className="flex flex-col gap-2 rounded-(--radius-control) border border-line bg-surface p-3"
        >
          <h3 className="text-base font-semibold">{t('demoStaff.x.packetTitle')}</h3>
          <p className="text-sm text-ink-muted">{t('demoStaff.x.packetNote')}</p>
          <ol className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line bg-paper">
            {ended.slice(0, 3).map((r) => (
              <li key={r.id} className="flex flex-col gap-0.5 p-3 text-sm [overflow-wrap:anywhere]">
                <span className="font-semibold">{r.name}</span>
                <span className="text-ink-muted">
                  {[t(`demoTab.type.${r.type}`), r.company, r.host].filter(Boolean).join(' · ')}
                </span>
                <span className="tabular-nums">
                  {t('demoStaff.x.in', { time: formatDateTime(language, r.signedIn) })}
                  {r.signedOut && r.ended?.by !== 'auto' && (
                    <> · {t('demoStaff.x.out', { time: formatDateTime(language, r.signedOut) })}</>
                  )}
                </span>
                <span>{status(t, r)}</span>
                {agreementOf(r.type) && (
                  <span>
                    {t('demoStaff.x.agreementSigned', { title: agreementOf(r.type) ?? '' })}
                  </span>
                )}
                {flag(t, r.certificate) && (
                  <span className="font-semibold text-danger">{flag(t, r.certificate)}</span>
                )}
                {r.certificate === 'current' && (
                  <span>{t('demoStaff.documents.flag.current')}</span>
                )}
              </li>
            ))}
          </ol>
        </div>
      )}
      <div className="flex flex-col gap-3 border-t border-line pt-4">
        <h3 className="text-base font-semibold">{t('demoStaff.share.title')}</h3>
        <p className="text-sm text-ink-muted">{t('demoStaff.share.intro')}</p>
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor="demo-share-until" className="text-sm font-medium">
            {t('demoStaff.share.until')}
          </label>
          <input
            id="demo-share-until"
            type="date"
            value={until}
            onChange={(e) => {
              setUntil(e.target.value);
            }}
            className={FIELD}
          />
        </div>
        <button
          type="button"
          onClick={() => {
            share.show(t('demoStaff.x.shareNote'));
          }}
          className={`${OUTLINE} w-full text-base`}
        >
          {t('demoStaff.share.create')}
        </button>
        {share.line}
      </div>
    </section>
  );
}
