// The demo's other tabs (decision 0102): a driver's booking, then the front desk
// and setup in the staff app's look (demo-staff/), at the made-up Sample Foods
// Plant. Everything here is sample data kept in this browser: nothing is
// fetched or sent, so a stranger never changes the shared demo or sees what
// another typed, and a reload puts it all back. Imports nothing that calls the
// server (e2e/demo-tabs.spec.ts and api/test/invariants/demo-kept-local.test.ts).
import type { EntryConfig } from '@app/shared';
import { useEffect, useRef, useState, type SyntheticEvent } from 'react';
import { useDemoI18n } from '../i18n/demo.tsx';
import { Button, ChoiceGroup, Screen, TextField } from '../ui/ui.tsx';
import { StaffSample, type StaffGo } from './demo-staff/StaffSample.tsx';
import { SampleLine, type DemoTab, type DeskView } from './DemoTabs.tsx';
import { siteLabel } from './site-label.ts';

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

export function DemoSample({
  tab,
  config,
  deskView,
  go,
}: {
  tab: DemoTab;
  config: EntryConfig;
  deskView: DeskView;
  go: StaffGo;
}) {
  if (tab === 'delivery') return <Delivery config={config} />;
  if (tab === 'front-desk')
    return <StaffSample tab="front-desk" config={config} view={deskView} go={go} />;
  return <StaffSample tab="setup" config={config} view="setup" go={go} />;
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
