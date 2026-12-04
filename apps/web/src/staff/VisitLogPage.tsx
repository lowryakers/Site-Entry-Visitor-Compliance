import type { VisitSummary } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice, TextField } from '../ui/ui.tsx';
import { formatDateTime, visitStatus } from './format.ts';

export function VisitLogPage() {
  const { t, language } = useStaffI18n();
  const [q, setQ] = useState('');
  const [fromDate, setFromDate] = useState('');
  const [visits, setVisits] = useState<VisitSummary[] | null>(null);
  const [failed, setFailed] = useState(false);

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
      <h1 className="text-2xl font-semibold tracking-tight">{t('log.title')}</h1>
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
            className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line bg-paper px-3 text-base"
          />
        </div>
      </div>
      {failed && <Notice tone="warning">{t('entry.loadFailed')}</Notice>}
      {visits?.length === 0 && <p className="text-ink-muted">{t('log.empty')}</p>}
      <ul className="flex flex-col divide-y divide-line rounded-(--radius-control) border border-line">
        {visits?.map((v) => (
          <li key={v.id}>
            <Link
              href={`/visits/${v.id}`}
              className="flex flex-col gap-0.5 px-4 py-3 hover:bg-surface"
            >
              <span className="font-semibold">{v.visitorName}</span>
              <span className="text-sm text-ink-muted">
                {[
                  localize(v.visitorTypeName, language),
                  v.company,
                  formatDateTime(language, v.signedInAt),
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </span>
              <span className="text-sm text-ink-muted">{visitStatus(t, v)}</span>
            </Link>
          </li>
        ))}
      </ul>
    </>
  );
}
