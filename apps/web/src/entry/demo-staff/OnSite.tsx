// On site, as staff/OnSitePage.tsx lays it out: the count, Roll call and Print
// list, then each person with a Sign out that asks first. Roll call is the
// real one's tap-when-found list. Both change only this page.
import { useState, type Dispatch, type SetStateAction } from 'react';
import { useDemoI18n } from '../../i18n/demo.tsx';
import type { DemoTab } from '../DemoTabs.tsx';
import type { Person } from './data.ts';
import { Badge, OUTLINE, PageTitle, formatTime, useFocusTitle, useSampleNote } from './parts.tsx';

export function OnSite({
  tab,
  people,
  setPeople,
  now,
}: {
  tab: DemoTab;
  people: Person[];
  setPeople: Dispatch<SetStateAction<Person[]>>;
  now: number;
}) {
  const { t, language } = useDemoI18n();
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rollCall, setRollCall] = useState(false);
  const [found, setFound] = useState<ReadonlySet<string>>(new Set());
  const printed = useSampleNote();
  useFocusTitle(tab, rollCall);
  const since = (p: Person) => formatTime(language, new Date(now - p.ago * 60_000));
  const typeName = (p: Person) => t(`demoTab.type.${p.type}`);

  if (rollCall)
    return (
      <>
        <PageTitle title={t('demoTab.desk.rollCallTitle')}>
          <p role="status" className="text-2xl font-semibold tabular-nums">
            {t('demoTab.desk.rollCallCount', { n: found.size, total: people.length })}
          </p>
        </PageTitle>
        <ul className="flex flex-col gap-2">
          {people.map((p) => {
            const here = found.has(p.id);
            return (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={here}
                  onClick={() => {
                    setFound((was) => {
                      const next = new Set(was);
                      if (here) next.delete(p.id);
                      else next.add(p.id);
                      return next;
                    });
                  }}
                  className="flex min-h-16 w-full items-center gap-3 rounded-(--radius-control) border-2 border-line bg-paper px-4 py-3 text-left aria-pressed:border-accent aria-pressed:bg-mint-100"
                >
                  <span
                    aria-hidden
                    className={`flex size-8 shrink-0 items-center justify-center rounded-md border-2 text-lg font-bold ${
                      here ? 'border-accent bg-accent text-accent-ink' : 'border-ink-muted'
                    }`}
                  >
                    {here ? '✓' : ''}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold [overflow-wrap:anywhere]">{p.name}</span>
                    <span className="block text-sm text-ink-muted [overflow-wrap:anywhere]">
                      {typeName(p)} · {p.company}
                    </span>
                  </span>
                  <span
                    className={`shrink-0 text-sm font-semibold ${here ? 'text-accent' : 'text-danger'}`}
                  >
                    {t(here ? 'demoTab.desk.here' : 'demoTab.desk.tapWhenFound')}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
        <button
          type="button"
          onClick={() => {
            setRollCall(false);
          }}
          className={`${OUTLINE} self-start`}
        >
          {t('demoTab.desk.back')}
        </button>
      </>
    );

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-3">
        <PageTitle title={t('demoTab.desk.title')}>
          <p className="text-lg text-ink-muted tabular-nums" role="status">
            {t('demoTab.desk.count', { n: people.length })}
            <span className="text-sm">
              {' '}
              · {t('demoStaff.onSite.updated', { time: formatTime(language, new Date(now)) })}
            </span>
          </p>
        </PageTitle>
        <div className="flex shrink-0 flex-wrap gap-2">
          {/* Solid red while anyone is here, outlined once the list is empty (decision 0018). */}
          <button
            type="button"
            onClick={() => {
              setFound(new Set());
              setRollCall(true);
            }}
            className={`flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border-2 border-danger px-4 text-sm font-semibold ${
              people.length === 0
                ? 'bg-paper text-danger hover:bg-danger/5'
                : 'bg-danger text-white hover:brightness-110'
            }`}
          >
            {t('demoTab.desk.rollCall')}
          </button>
          <button
            type="button"
            onClick={() => {
              printed.show(t('demoStaff.x.printNote'));
            }}
            className={OUTLINE}
          >
            {t('demoStaff.onSite.print')}
          </button>
        </div>
      </div>
      {printed.line}
      {people.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-(--radius-card) border border-line bg-paper p-6 sm:p-8">
          <p className="text-lg">{t('demoTab.desk.empty')}</p>
        </div>
      ) : (
        <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper shadow-xs">
          {people.map((p) => (
            <li
              key={p.id}
              className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6"
            >
              <div className="flex min-w-0 flex-col items-start [overflow-wrap:anywhere]">
                <p className="text-lg font-semibold">{p.name}</p>
                <p className="text-sm text-ink-muted">
                  {[typeName(p), p.company, p.host && `${t('demoStaff.visit.host')}: ${p.host}`]
                    .filter(Boolean)
                    .join(' · ')}
                </p>
                <p className="text-sm text-ink-muted tabular-nums">
                  {t('demoTab.desk.since', { time: since(p) })}
                </p>
                {(p.certificate === 'missing' || p.certificate === 'expired') && (
                  <p className="text-sm font-semibold text-danger">
                    {t(
                      p.certificate === 'missing'
                        ? 'demoStaff.documents.flag.missing'
                        : 'demoStaff.documents.flag.expired',
                    )}
                  </p>
                )}
                {p.certificate === 'current' && (
                  <Badge>{t('demoStaff.documents.flag.current')}</Badge>
                )}
              </div>
              <div className="flex max-w-full flex-wrap gap-2">
                {confirming === p.id ? (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        setPeople((was) => was.filter((o) => o.id !== p.id));
                        setConfirming(null);
                      }}
                      className="min-h-(--spacing-touch) max-w-full rounded-(--radius-control) bg-danger px-4 text-sm font-semibold text-white [overflow-wrap:anywhere]"
                    >
                      {t('demoTab.desk.confirmSignOut', { name: p.name })}
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setConfirming(null);
                      }}
                      className={OUTLINE}
                    >
                      {t('demoTab.desk.cancel')}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setConfirming(p.id);
                    }}
                    aria-label={`${t('demoTab.desk.signOut')}: ${p.name}`}
                    className={OUTLINE}
                  >
                    {t('demoTab.desk.signOut')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}
