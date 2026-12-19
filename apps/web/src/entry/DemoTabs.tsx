// The demo's tabs (decision 0102): the check-in, then a sample booking, the
// front desk and setup. The check-in (children) is the first tab and is as it
// always was; the others are samples kept in this browser (DemoSamples.tsx).
// Fetched on the demo only, so a real site's first download never carries it.
import type { EntryConfig } from '@app/shared';
import { useState, type KeyboardEvent, type ReactNode } from 'react';
import { useDemoI18n } from '../i18n/demo.tsx';
import { onDemand } from '../ui/on-demand.tsx';
import { retryableImport } from '../ui/retryable-import.ts';

export const DEMO_TABS = ['visitor', 'delivery', 'front-desk', 'setup'] as const;
export type DemoTab = (typeof DEMO_TABS)[number];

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
                <Sample tab={id} config={config} />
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
