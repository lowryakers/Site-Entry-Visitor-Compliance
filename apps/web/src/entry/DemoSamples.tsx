// The demo's other tabs (decision 0102): a driver's booking, the front desk and
// setup, at the made-up Sample Foods Plant. Everything here is sample data kept
// in this browser: nothing is fetched or sent, so a stranger never changes the
// shared demo or sees what another typed, and a reload puts it all back.
// Imports nothing that calls the server (e2e/demo-tabs.spec.ts checks it).
import type { EntryConfig, Question } from '@app/shared';
import { localize } from '@app/shared/locale';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useDemoI18n } from '../i18n/demo.tsx';
import type { DemoMessageKey } from '../i18n/demo-en.ts';
import { Button, ChoiceGroup, Screen, TextField } from '../ui/ui.tsx';
import { SampleLine, type DemoTab } from './DemoTabs.tsx';
import { siteLabel } from './site-label.ts';

type T = ReturnType<typeof useDemoI18n>['t'];

/**
 * After a screen changes, the page goes back to the top, so the tab bar stays
 * in view, and its title is where reading starts again: focused without
 * scrolling, as useNewScreen does (decision 0111).
 */
function useFocusTitle(tab: DemoTab, key: unknown) {
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    const title = document.querySelector<HTMLElement>(`#demo-panel-${tab} h1`);
    if (!title) return;
    title.tabIndex = -1;
    title.focus({ preventScroll: true });
  }, [tab, key]);
}

export function DemoSample({ tab, config }: { tab: DemoTab; config: EntryConfig }) {
  if (tab === 'delivery') return <Delivery config={config} />;
  if (tab === 'front-desk') return <FrontDesk config={config} />;
  return <Setup config={config} />;
}

// --- Delivery / appointment: a booking as a driver sees it. Books nothing. ---

const KINDS = ['delivery', 'pickup', 'visit'] as const;
/** Tomorrow's open dock times, in this browser's own time. */
const SLOTS = [
  [8, 0],
  [9, 30],
  [11, 0],
  [13, 30],
] as const;
const slotTime = (index: number) => {
  const at = new Date();
  at.setDate(at.getDate() + 1);
  const [h, m] = SLOTS[index] ?? SLOTS[0];
  at.setHours(h, m, 0, 0);
  return at;
};

function Delivery({ config }: { config: EntryConfig }) {
  const { t, language } = useDemoI18n();
  const [kind, setKind] = useState<string>('delivery');
  const [slot, setSlot] = useState('0');
  const [name, setName] = useState('Sam Rivera');
  const [company, setCompany] = useState('Sample Freight Co.');
  const [reference, setReference] = useState('PO 10482');
  const [booked, setBooked] = useState(false);
  useFocusTitle('delivery', booked);
  const when = (index: number) =>
    new Intl.DateTimeFormat(language, {
      weekday: 'long',
      hour: 'numeric',
      minute: '2-digit',
    }).format(slotTime(index));
  const eyebrow = siteLabel(config.site);

  if (booked)
    return (
      <>
        <SampleLine text={t('demoTab.delivery.sample')} />
        <Screen
          eyebrow={eyebrow}
          title={t('demoTab.delivery.booked')}
          footer={
            // Its own key: without one React turns this node into the form's
            // submit button below, and the tap's default action then books
            // again, so "Book another" seemed to do nothing (decision 0111).
            <Button
              key="book-another"
              variant="secondary"
              onClick={() => {
                setBooked(false);
              }}
            >
              {t('demoTab.delivery.again')}
            </Button>
          }
        >
          <div>
            <p className="text-sm text-ink-muted">{t('demoTab.delivery.code')}</p>
            <p className="text-3xl font-semibold tracking-wider">DEMO-0417</p>
          </div>
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2">
            <dt className="text-ink-muted">{t('demoTab.delivery.when')}</dt>
            <dd className="[overflow-wrap:anywhere]">{when(Number(slot))}</dd>
            <dt className="text-ink-muted">{t('demoTab.delivery.where')}</dt>
            <dd className="[overflow-wrap:anywhere]">
              {config.site.organizationName}, {config.site.locationName}
            </dd>
          </dl>
          <p>{t('demoTab.delivery.next')}</p>
        </Screen>
      </>
    );

  const book = (e: SyntheticEvent) => {
    e.preventDefault();
    setBooked(true);
  };
  return (
    <>
      <SampleLine text={t('demoTab.delivery.sample')} />
      <Screen
        eyebrow={eyebrow}
        title={t('demoTab.delivery.title')}
        footer={
          <Button key="book" type="submit" form="demo-booking">
            {t('demoTab.delivery.book')}
          </Button>
        }
      >
        <form id="demo-booking" onSubmit={book} className="flex flex-col gap-5">
          <ChoiceGroup
            legend={t('demoTab.delivery.kind')}
            options={KINDS.map((k) => ({ value: k, label: t(`demoTab.delivery.kind.${k}`) }))}
            value={kind}
            onChange={setKind}
          />
          <ChoiceGroup
            legend={t('demoTab.delivery.time')}
            options={SLOTS.map((_, i) => ({ value: String(i), label: when(i) }))}
            value={slot}
            onChange={setSlot}
          />
          <TextField
            label={t('demoTab.delivery.name')}
            value={name}
            onChange={setName}
            autoComplete="off"
          />
          <TextField
            label={t('demoTab.delivery.company')}
            value={company}
            onChange={setCompany}
            autoComplete="off"
          />
          <TextField
            label={t('demoTab.delivery.reference')}
            value={reference}
            onChange={setReference}
            autoComplete="off"
          />
        </form>
      </Screen>
    </>
  );
}

// --- Front desk: who is on site, and roll call. Changes stay in this tab. ---

interface Person {
  id: string;
  name: string;
  type: 'visitor' | 'contractor' | 'driver';
  company: string;
  host: string | null;
  /** Minutes ago they signed in. */
  ago: number;
}

/** Made-up people. A fresh copy each load: nothing is kept anywhere. */
const SAMPLE_PEOPLE: readonly Person[] = [
  {
    id: 'p1',
    name: 'Alex Morgan',
    type: 'visitor',
    company: 'Northside Packaging',
    host: 'Jordan Lee',
    ago: 25,
  },
  {
    id: 'p2',
    name: 'Priya Shah',
    type: 'contractor',
    company: 'Valley Electric',
    host: null,
    ago: 70,
  },
  {
    id: 'p3',
    name: 'Luis Ortega',
    type: 'driver',
    company: 'Sample Freight Co.',
    host: null,
    ago: 12,
  },
  {
    id: 'p4',
    name: 'Dana Kim',
    type: 'visitor',
    company: 'Example Labs',
    host: 'Jordan Lee',
    ago: 140,
  },
  {
    id: 'p5',
    name: 'Chris Walker',
    type: 'contractor',
    company: 'Summit Refrigeration',
    host: null,
    ago: 95,
  },
];

function FrontDesk({ config }: { config: EntryConfig }) {
  const { t, language } = useDemoI18n();
  const [people, setPeople] = useState(() => [...SAMPLE_PEOPLE]);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [rollCall, setRollCall] = useState(false);
  const [found, setFound] = useState<ReadonlySet<string>>(new Set());
  const [now] = useState(() => Date.now());
  useFocusTitle('front-desk', rollCall);
  const since = (p: Person) =>
    new Intl.DateTimeFormat(language, { hour: 'numeric', minute: '2-digit' }).format(
      new Date(now - p.ago * 60_000),
    );
  const typeName = (p: Person) => t(`demoTab.type.${p.type}` satisfies DemoMessageKey);
  const eyebrow = siteLabel(config.site);

  if (rollCall)
    return (
      <>
        <SampleLine text={t('demoTab.desk.sample')} />
        <Screen
          eyebrow={eyebrow}
          title={t('demoTab.desk.rollCallTitle')}
          footer={
            <Button
              variant="secondary"
              onClick={() => {
                setRollCall(false);
              }}
            >
              {t('demoTab.desk.back')}
            </Button>
          }
        >
          <p role="status" className="text-2xl font-semibold tabular-nums">
            {t('demoTab.desk.rollCallCount', { n: found.size, total: people.length })}
          </p>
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
                    className="flex min-h-16 w-full items-center gap-3 rounded-(--radius-control) border-2 border-line px-4 py-3 text-left aria-pressed:border-accent aria-pressed:bg-accent/10"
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
        </Screen>
      </>
    );

  return (
    <>
      <SampleLine text={t('demoTab.desk.sample')} />
      <Screen eyebrow={eyebrow} title={t('demoTab.desk.title')}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p role="status" className="text-lg text-ink-muted tabular-nums">
            {t('demoTab.desk.count', { n: people.length })}
          </p>
          <button
            type="button"
            onClick={() => {
              setFound(new Set());
              setRollCall(true);
            }}
            className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) border-2 border-danger bg-danger px-4 font-semibold text-white hover:brightness-110"
          >
            {t('demoTab.desk.rollCall')}
          </button>
        </div>
        {people.length === 0 ? (
          <p>{t('demoTab.desk.empty')}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper">
            {people.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 px-4 py-3">
                <div className="min-w-0">
                  <p className="text-lg font-semibold [overflow-wrap:anywhere]">{p.name}</p>
                  <p className="text-sm text-ink-muted [overflow-wrap:anywhere]">
                    {[typeName(p), p.company, p.host && t('demoTab.desk.host', { name: p.host })]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                  <p className="text-sm text-ink-muted tabular-nums">
                    {t('demoTab.desk.since', { time: since(p) })}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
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
                        className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold"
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
                      className="min-h-(--spacing-touch) rounded-(--radius-control) border border-line px-4 text-sm font-semibold hover:bg-surface active:bg-line"
                    >
                      {t('demoTab.desk.signOut')}
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Screen>
    </>
  );
}

// --- Setup: the sample site's own agreements and questions, read-only. ---

const questionKind = (t: T, q: Question) =>
  t(
    q.type === 'yes_no'
      ? 'demoTab.setup.yesNo'
      : q.type === 'choice'
        ? 'demoTab.setup.choice'
        : 'demoTab.setup.text',
  );

function Setup({ config }: { config: EntryConfig }) {
  const { t, language } = useDemoI18n();
  return (
    <>
      <SampleLine text={t('demoTab.setup.sample')} />
      <Screen eyebrow={siteLabel(config.site)} title={t('demoTab.setup.title')}>
        {config.visitorTypes.map((vt) => (
          <section key={vt.id} aria-labelledby={`setup-${vt.key}`} className="flex flex-col gap-3">
            <h2 id={`setup-${vt.key}`} className="text-xl font-semibold">
              {localize(vt.name, language)}
            </h2>
            <h3 className="font-semibold">{t('demoTab.setup.questions')}</h3>
            {vt.questions.length === 0 ? (
              <p className="text-ink-muted">{t('demoTab.setup.noQuestions')}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper">
                {vt.questions.map((q) => (
                  <li key={q.key} className="px-4 py-3">
                    <p className="[overflow-wrap:anywhere]">{localize(q.label, language)}</p>
                    <p className="text-sm text-ink-muted">
                      {questionKind(t, q)}
                      {q.type === 'yes_no' && q.allowedAnswer && ` · ${t('demoTab.setup.stops')}`}
                    </p>
                  </li>
                ))}
              </ul>
            )}
            <h3 className="font-semibold">{t('demoTab.setup.agreements')}</h3>
            <ul className="flex flex-col divide-y divide-line rounded-(--radius-card) border border-line bg-paper">
              {vt.agreements.map((a) => (
                <li key={a.key}>
                  <details className="group">
                    <summary className="flex min-h-(--spacing-touch) cursor-pointer items-center justify-between gap-3 px-4 py-2">
                      <span className="min-w-0 font-medium [overflow-wrap:anywhere]">
                        {localize(a.title, language)}
                      </span>
                      <span className="shrink-0 text-sm text-ink-muted">
                        {t(a.requireSignature ? 'demoTab.setup.signed' : 'demoTab.setup.read')}
                      </span>
                    </summary>
                    <p className="px-4 pb-4 text-sm whitespace-pre-line [overflow-wrap:anywhere]">
                      {localize(a.body, language)}
                    </p>
                  </details>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </Screen>
    </>
  );
}
