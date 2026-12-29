// The demo's staff-side sample (decision 0102, addendum): the Front desk and
// Setup tabs drawn in the signed-in staff app's look (.staff-shell, its header
// and nav pills, its column), with made-up data kept in this page. It mounts no
// staff screen and imports nothing from staff/ or staff-api.ts: every view is
// rebuilt here, and nothing is fetched, sent, stored or written to the address.
import type { EntryConfig } from '@app/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useDemoI18n } from '../../i18n/demo.tsx';
import { EntrisaLogo } from '../../ui/EntrisaLogo.tsx';
import { LanguageToggle } from '../../ui/ui.tsx';
import type { DemoTab, StaffView } from '../DemoTabs.tsx';
import { SAMPLE_PEOPLE } from './data.ts';
import { Invites, sampleInvites } from './Invites.tsx';
import { OnSite } from './OnSite.tsx';
import { Qr } from './Qr.tsx';
import { Setup } from './Setup.tsx';
import { VisitLog, type LogFilter } from './VisitLog.tsx';

// About 1040px on a desktop; the full width, less a margin, on a phone (StaffApp.tsx).
const COLUMN = 'mx-auto w-full max-w-[65rem] px-4 sm:px-6';

const NAV: readonly { id: StaffView; label: Parameters<ReturnType<typeof useDemoI18n>['t']>[0] }[] =
  [
    { id: 'on-site', label: 'demoStaff.nav.onSite' },
    { id: 'visit-log', label: 'demoStaff.nav.log' },
    { id: 'invites', label: 'demoStaff.nav.invites' },
    { id: 'qr', label: 'demoStaff.nav.qr' },
    { id: 'setup', label: 'demoStaff.nav.setup' },
  ];

/** Where the inner nav sends someone: another staff view, or the check-in tab. */
export type StaffGo = (to: StaffView | 'visitor') => void;

export function StaffSample({
  config,
  tab,
  view,
  go,
}: {
  config: EntryConfig;
  tab: Extract<DemoTab, 'front-desk' | 'setup'>;
  view: StaffView;
  go: StaffGo;
}) {
  const { t } = useDemoI18n();
  // The desk's sample, kept while moving between its views; a reload resets it.
  const [people, setPeople] = useState(() => [...SAMPLE_PEOPLE]);
  const [now] = useState(() => Date.now());
  const [invites, setInvites] = useState(() => sampleInvites(config, now));
  const [filter, setFilter] = useState<LogFilter>({ q: '', from: '', show: 'all' });
  const site = config.site.organizationName;

  return (
    <div className="staff-shell flex flex-col pb-[max(2.5rem,env(safe-area-inset-bottom))]">
      <div className="border-b border-line">
        <div className={`${COLUMN} flex flex-col gap-1 py-2`}>
          <div className="flex items-center justify-between gap-x-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* Entrisa's mark first; the site's own name beside it, quieter. */}
              <span className="flex min-h-(--spacing-touch) shrink-0 items-center">
                <EntrisaLogo variant="horizontal-teal" height={28} />
              </span>
              <span aria-hidden className="hidden h-6 w-px shrink-0 bg-line sm:block" />
              <p className="hidden min-w-0 truncate text-sm font-medium text-ink-muted sm:block">
                {site}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <LanguageToggle />
              {/* In place of Help and Sign out: nobody is signed in here. */}
              <SampleBadge className="hidden sm:inline-flex" />
            </div>
          </div>
          {/* On a phone the site name and the badge get their own line. */}
          <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 sm:hidden">
            <p className="min-w-0 truncate text-sm font-medium text-ink-muted">{site}</p>
            <SampleBadge className="inline-flex" />
          </div>
          <NavRow label={t('demoStaff.x.nav')} current={view}>
            {NAV.map((item) => (
              <button
                key={item.id}
                type="button"
                aria-current={view === item.id ? 'page' : undefined}
                onClick={() => {
                  go(item.id);
                }}
                className="flex min-h-(--spacing-touch) min-w-(--spacing-touch) shrink-0 items-center justify-center rounded-full px-2.5 text-sm font-medium whitespace-nowrap text-ink-muted hover:bg-paper hover:text-ink active:bg-line sm:px-4 aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-ink"
              >
                {t(item.label)}
              </button>
            ))}
          </NavRow>
        </div>
      </div>
      <div className={`${COLUMN} flex flex-1 flex-col gap-4 pt-4 sm:gap-6 sm:pt-6`}>
        <p className="text-sm text-ink-muted">
          {t(view === 'setup' ? 'demoTab.setup.sample' : 'demoTab.desk.sample')}
        </p>
        {view === 'on-site' && <OnSite tab={tab} people={people} setPeople={setPeople} now={now} />}
        {view === 'visit-log' && (
          <VisitLog
            config={config}
            people={people}
            now={now}
            filter={filter}
            setFilter={setFilter}
          />
        )}
        {view === 'invites' && (
          <Invites config={config} invites={invites} setInvites={setInvites} now={now} />
        )}
        {view === 'qr' && <Qr site={site} go={go} />}
        {view === 'setup' && <Setup config={config} go={go} />}
      </div>
    </div>
  );
}

/** Says this is a sample, where the real app has Help and Sign out. Not a control. */
function SampleBadge({ className }: { className: string }) {
  const { t } = useDemoI18n();
  return (
    <span
      className={`${className} items-center rounded-full border border-notice-line bg-notice px-2.5 py-0.5 text-sm font-semibold text-ink`}
    >
      {t('demoStaff.x.badge')}
    </span>
  );
}

// Room kept beside the current pill when the row scrolls to it: clear of the fade.
const PILL_MARGIN = 32;

/**
 * The pills, one row on a phone, as the real TabRow: if they do not fit (in
 * Spanish, say), the row scrolls sideways on its own; the page never does. It
 * moves to show the current pill, and fades at the right while more are hidden.
 */
function NavRow({
  label,
  current,
  children,
}: {
  label: string;
  current: StaffView;
  children: ReactNode;
}) {
  const { language } = useDemoI18n();
  const row = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);
  const measure = useCallback(() => {
    const el = row.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);
  useLayoutEffect(() => {
    const el = row.current;
    const pill = el?.querySelector('[aria-current="page"]');
    if (el && pill && el.scrollWidth > el.clientWidth) {
      const r = el.getBoundingClientRect();
      const b = pill.getBoundingClientRect();
      if (b.left < r.left + PILL_MARGIN) el.scrollLeft -= r.left + PILL_MARGIN - b.left;
      else if (b.right > r.right - PILL_MARGIN) el.scrollLeft += b.right - (r.right - PILL_MARGIN);
    }
    measure();
  }, [current, language, measure]);
  useEffect(() => {
    const el = row.current;
    if (!el) return;
    const resized = new ResizeObserver(measure);
    resized.observe(el);
    return () => {
      resized.disconnect();
    };
  }, [measure]);
  return (
    <nav
      ref={row}
      aria-label={label}
      onScroll={measure}
      className={`-m-1.5 flex gap-1 overflow-x-auto p-1.5 [scrollbar-width:none] sm:m-0 sm:-mx-1 sm:flex-wrap sm:overflow-visible sm:p-0 sm:[mask-image:none] ${
        more ? '[mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)]' : ''
      }`}
    >
      {children}
    </nav>
  );
}
