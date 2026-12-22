// The demo's tabs (decision 0102): the check-in, then a sample booking, the
// front desk and setup. The check-in (children) is the first tab and is as it
// always was; the others are samples kept in this browser (DemoSamples.tsx).
// Fetched on the demo only, so a real site's first download never carries it.
import type { EntryConfig } from '@app/shared';
import { useEffect, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDemoI18n } from '../i18n/demo.tsx';
import { onDemand } from '../ui/on-demand.tsx';
import { retryableImport } from '../ui/retryable-import.ts';

export const DEMO_TABS = ['visitor', 'delivery', 'front-desk', 'setup'] as const;
export type DemoTab = (typeof DEMO_TABS)[number];
/** The staff-side sample's views: four at the front desk, then Setup (its own tab). */
export type DeskView = 'on-site' | 'visit-log' | 'invites' | 'qr';
export type StaffView = DeskView | 'setup';

// The other tabs and their sample data: their own file, fetched when one is
// opened. Nothing in it calls the server (e2e/demo-tabs.spec.ts).
const importSamples = retryableImport(() => import('./DemoSamples.tsx'), '__chunk:DemoSamples__');
const Sample = onDemand(() => importSamples().then((m) => m.DemoSample)).Component;

/** The tab a link names (/try#front-desk); the check-in when it names none. */
const tabFromLink = (): DemoTab =>
  DEMO_TABS.find((tab) => tab !== 'visitor' && `#${tab}` === window.location.hash) ?? 'visitor';

/**
 * The tabs pattern (tablist, tab, tabpanel; arrow keys, Home and End, in
 * reading order on the phone's two rows too). A tab
 * once opened stays mounted, hidden, so going back finds it as it was left;
 * a reload starts every sample afresh.
 */
export function DemoTabs({ config, children }: { config: EntryConfig; children: ReactNode }) {
  const { t } = useDemoI18n();
  const [tab, setTab] = useState(tabFromLink);
  const [opened, setOpened] = useState<ReadonlySet<DemoTab>>(() => new Set([tab]));
  // Front desk and Setup share the staff-side sample's nav: its Setup pill is
  // the Setup tab, its other pills the Front desk tab's views (decision 0102,
  // addendum). The desk's view is kept here so its pills can be used from Setup.
  const [deskView, setDeskView] = useState<DeskView>('on-site');
  // Moved by a pill or a button in the sample: the new view's heading is focused.
  const [moved, setMoved] = useState(0);
  const select = (next: DemoTab, focus = false) => {
    setTab(next);
    setOpened((was) => new Set(was).add(next));
    // In the address, so a reload or a shared link opens the same tab.
    const { pathname, search } = window.location;
    window.history.replaceState(
      window.history.state,
      '',
      next === 'visitor' ? pathname + search : `${pathname}${search}#${next}`,
    );
    if (focus) document.getElementById(`demo-tab-${next}`)?.focus();
  };
  const go = (to: StaffView | 'visitor') => {
    if (to === 'visitor' || to === 'setup') select(to);
    else {
      setDeskView(to);
      select('front-desk');
    }
    setMoved((n) => n + 1);
  };
  useEffect(() => {
    if (moved === 0) return;
    // Back to the top, so the tab bar is in view, and the new view's title
    // focused without scrolling (useNewScreen). A tab opened for the first time
    // may still be loading: look again for a few frames.
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' });
    let tries = 60;
    let frame = 0;
    const look = () => {
      const title = document.querySelector<HTMLElement>(`#demo-panel-${tab}:not([hidden]) h1`);
      if (title) {
        title.tabIndex = -1;
        title.focus({ preventScroll: true });
      } else if (--tries > 0) frame = requestAnimationFrame(look);
    };
    look();
    return () => {
      cancelAnimationFrame(frame);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- on a move only, to the tab it moved to
  }, [moved]);
  const onKey = (e: KeyboardEvent) => {
    const at = DEMO_TABS.indexOf(tab);
    const to = {
      ArrowRight: (at + 1) % DEMO_TABS.length,
      ArrowLeft: (at + DEMO_TABS.length - 1) % DEMO_TABS.length,
      Home: 0,
      End: DEMO_TABS.length - 1,
    }[e.key];
    if (to === undefined) return;
    e.preventDefault();
    select(DEMO_TABS[to] ?? 'visitor', true);
  };
  return (
    <>
      {/* On a phone, two rows of two, in reading order, so every tab shows
          whole in either language and nothing scrolls sideways; from a
          tablet up, one centered row (decision 0111, amending 0102). */}
      <div className="border-b border-line bg-paper">
        <div
          role="tablist"
          aria-label={t('demoTab.tabs')}
          onKeyDown={onKey}
          className="mx-auto grid grid-cols-2 gap-x-1 px-3 sm:flex sm:w-max sm:max-w-full sm:justify-center"
        >
          {DEMO_TABS.map((id) => (
            <button
              key={id}
              type="button"
              role="tab"
              id={`demo-tab-${id}`}
              aria-selected={tab === id}
              aria-controls={opened.has(id) ? `demo-panel-${id}` : undefined}
              tabIndex={tab === id ? 0 : -1}
              onClick={() => {
                select(id);
              }}
              className="min-h-(--spacing-touch) min-w-(--spacing-touch) shrink-0 border-b-[3px] border-transparent px-3 text-sm font-semibold [overflow-wrap:anywhere] text-ink-muted outline-ink hover:text-ink focus-visible:outline-3 focus-visible:-outline-offset-4 aria-selected:border-accent aria-selected:text-ink"
            >
              {t(`demoTab.tab.${id}`)}
            </button>
          ))}
        </div>
      </div>
      {DEMO_TABS.map(
        (id) =>
          opened.has(id) && (
            <div
              key={id}
              role="tabpanel"
              id={`demo-panel-${id}`}
              aria-labelledby={`demo-tab-${id}`}
              hidden={tab !== id}
            >
              {id === 'visitor' ? (
                <>
                  <SampleLine text={t('demoTab.visitor.sample')} />
                  {children}
                </>
              ) : (
                <Sample tab={id} config={config} deskView={deskView} go={go} />
              )}
            </div>
          ),
      )}
    </>
  );
}

/** A tab's own line saying it is a sample, above its screen. */
export function SampleLine({ text }: { text: string }) {
  return <p className="mx-auto max-w-md px-5 pt-3 text-sm text-ink-muted md:max-w-lg">{text}</p>;
}
