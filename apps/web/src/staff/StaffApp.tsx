// The site's own app, loaded only after a staff member opens it, so none of it
// is downloaded by a visitor scanning a QR code.
import type { BillingState, SessionInfo } from '@app/shared';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, Redirect, Route, Switch, useLocation, useRoute } from 'wouter';
import { ApiError } from '../api.ts';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { EntrisaLogo } from '../ui/EntrisaLogo.tsx';
import { Screen, LanguageToggle } from '../ui/ui.tsx';
import { BillingPage } from './BillingPage.tsx';
import { RefundPage } from './RefundPage.tsx';
import {
  BACK_FROM_CHECKOUT,
  returnFromCheckoutStartedOnStart,
  forgetCheckoutFrom,
  noteReturnFromCheckout,
} from './checkout-from-start.ts';
import { CancelPage } from './CancelPage.tsx';
import { HELP_PANEL_ID, HelpPanel } from './HelpPanel.tsx';
import { forget, rememberSession, savedSession, sessionEnded } from './offline.ts';
import { OnSitePage } from './OnSitePage.tsx';
import { PosterPage } from './PosterPage.tsx';
import { PreviewPage } from './PreviewPage.tsx';
import { AgreementEditor } from './setup/AgreementEditor.tsx';
import { PaperFormReview, PaperFormStart } from './setup/PaperFormPages.tsx';
import { PaperSheetScanPage } from './setup/PaperSheetScanPage.tsx';
import { ProcedurePage } from './setup/ProcedurePage.tsx';
import { PackUpdatePage } from './setup/PackUpdatePage.tsx';
import { SetupPage } from './setup/SetupPage.tsx';
import { TypeEditor } from './setup/TypeEditor.tsx';
import { QrPage } from './QrPage.tsx';
import { RollCallPage } from './RollCallPage.tsx';
import { SchedulePage } from './SchedulePage.tsx';
import { SchedulePosterPage } from './SchedulePosterPage.tsx';
import { VisitLogPage } from './VisitLogPage.tsx';
import { VisitPage } from './VisitPage.tsx';
import { InvitesPage } from './InvitesPage.tsx';
import { LeaveGuard } from './leave-guard.tsx';
import { PageTitle } from './parts.tsx';

function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const [active] = useRoute(href === '/' ? '/' : `${href}/*?`);
  // The current tab is a filled pill in bold, not just a different colour.
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className="flex min-h-(--spacing-touch) shrink-0 items-center rounded-full px-2.5 text-sm font-medium whitespace-nowrap text-ink-muted sm:px-4 hover:bg-paper hover:text-ink active:bg-line aria-[current=page]:bg-accent aria-[current=page]:font-semibold aria-[current=page]:text-accent-ink"
    >
      {children}
    </Link>
  );
}

// Room kept beside the current tab when the row scrolls to it: clear of the fade.
const TAB_MARGIN = 32;

/**
 * The tabs, one row on a phone: narrower tabs, and if they still do not fit (in
 * Spanish, say), the row scrolls sideways on its own; the page never does. The
 * padding keeps the focus ring inside the scrolling row. On every new page or
 * language the row itself (never the page) moves to show the current tab, at
 * once, and fades at the right edge while more tabs are hidden there.
 */
function TabRow({ label, children }: { label: string; children: ReactNode }) {
  const { language } = useStaffI18n();
  const [location] = useLocation();
  const row = useRef<HTMLElement>(null);
  const [more, setMore] = useState(false);

  const measure = useCallback(() => {
    const el = row.current;
    if (el) setMore(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
  }, []);

  useLayoutEffect(() => {
    const el = row.current;
    const tab = el?.querySelector('[aria-current="page"]');
    if (el && tab && el.scrollWidth > el.clientWidth) {
      const r = el.getBoundingClientRect();
      const b = tab.getBoundingClientRect();
      if (b.left < r.left + TAB_MARGIN) el.scrollLeft -= r.left + TAB_MARGIN - b.left;
      else if (b.right > r.right - TAB_MARGIN) el.scrollLeft += b.right - (r.right - TAB_MARGIN);
    }
    measure();
  }, [location, language, measure]);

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

// About 1040px on a desktop; the full width, less a margin, on a phone.
const COLUMN = 'mx-auto w-full max-w-[65rem] px-4 sm:px-6';

// Asks before leaving while a save is on its way, for every screen below.
export default function StaffApp() {
  return (
    <LeaveGuard>
      <StaffShell />
    </LeaveGuard>
  );
}

function StaffShell() {
  const { t, language } = useStaffI18n();
  const [, navigate] = useLocation();
  // The QR screen says a lapsed site's QR code is off itself; the banner would repeat it.
  const [onQrPage] = useRoute('/qr');
  // The visitor sign-in preview (decision 0057): the visitor's screens, not this shell.
  const [previewing, preview] = useRoute('/preview/:entryPointId');
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [billingFailed, setBillingFailed] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const helpButton = useRef<HTMLButtonElement>(null);
  // Read billing again (the Billing page asks after Stripe's portal, and when
  // the tab comes back): a failure keeps what is on screen.
  const refreshBilling = useCallback(
    () => staffApi.billing().then(setBilling, () => undefined),
    [],
  );

  // Back from a Checkout started on "Your site is ready": on to the next step,
  // the poster (decision 0073), not Billing.
  useEffect(() => {
    const to = returnFromCheckoutStartedOnStart();
    if (!to) return;
    forgetCheckoutFrom();
    noteReturnFromCheckout();
    navigate(to, { replace: true, state: BACK_FROM_CHECKOUT });
  }, [navigate]);

  useEffect(() => {
    staffApi.me().then(
      (s) => {
        setSession(s);
        rememberSession(s);
        // Billing state decides the banner and the Billing link; without it the app still works.
        staffApi.billing().then(setBilling, () => {
          setBilling(null);
          setBillingFailed(true);
        });
      },
      (e: unknown) => {
        if (e instanceof ApiError && e.code === 'unauthorized') {
          // The session ended: what it kept on this phone goes with it, but a
          // roll call not yet sent, kept for the next sign-in (decision 0122).
          const saved = savedSession();
          if (saved) sessionEnded(saved.user.id);
          navigate('~/login', { replace: true });
        } else if (e instanceof ApiError && e.code === 'network') {
          // No signal: open with who was signed in last, so the roll call works (decision 0071).
          const saved = savedSession();
          if (saved) {
            setSession(saved);
            setBillingFailed(true);
          }
        }
      },
    );
  }, [navigate]);

  // Keeps the app's own files on this phone, so it opens with no signal (decision 0071).
  useEffect(() => {
    if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
    navigator.serviceWorker
      .register('/app-sw.js', { scope: '/app' })
      .then(() => navigator.serviceWorker.ready)
      .then((registration) => {
        // The files this page loaded before the worker was there to see them.
        const keep = performance
          .getEntriesByType('resource')
          .map((entry) => entry.name)
          .filter((name) => /^\/(assets|brand)\//.test(new URL(name).pathname))
          .filter((name) => name.startsWith(location.origin));
        registration.active?.postMessage({ keep });
      })
      .catch(() => undefined);
  }, []);

  if (!session) return <Screen title={t('common.loading')} />;

  // Changing questions and agreements is for owners and admins (the API enforces it too).
  const canEdit = session.user.role === 'owner' || session.user.role === 'admin';
  // Billing is the owner's alone (decision 0022); the API enforces it too.
  const isOwner = session.user.role === 'owner';
  // Someone with some of the locations (decision 0106): their names. Scheduling,
  // invites and the kiosk are the first location's, so need it.
  const myLocations = session.user.locations?.names ?? null;
  const firstLocation = session.user.locations?.includesFirst ?? true;

  // Owners and admins only, like the API; anyone else finds no such page.
  if (previewing && canEdit) return <PreviewPage entryPointId={preview.entryPointId} />;

  const signOut = async () => {
    // What this staff member kept on the phone goes first, signal or not.
    forget(session.user.id);
    await staffApi.logout().catch(() => undefined);
    navigate('~/login', { replace: true });
  };

  return (
    <div className="staff-shell flex min-h-dvh flex-col">
      <header className="border-b border-line pt-[env(safe-area-inset-top)] print:hidden">
        <div className={`${COLUMN} flex flex-col gap-1 py-2`}>
          <div className="flex items-center justify-between gap-x-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* Entrisa's mark first; the customer's own site name beside it, quieter. */}
              <Link href="/" className="flex min-h-(--spacing-touch) shrink-0 items-center">
                <EntrisaLogo height={28} />
              </Link>
              <span aria-hidden className="hidden h-6 w-px shrink-0 bg-line sm:block" />
              <p className="hidden min-w-0 truncate text-sm font-medium text-ink-muted sm:block">
                {session.organization.name}
              </p>
            </div>
            <div className="flex shrink-0 items-center">
              <LanguageToggle />
              <button
                ref={helpButton}
                type="button"
                aria-expanded={helpOpen}
                aria-controls={HELP_PANEL_ID}
                onClick={() => {
                  setHelpOpen(!helpOpen);
                }}
                className="min-h-(--spacing-touch) rounded-(--radius-control) px-2.5 text-sm font-medium text-ink-muted hover:bg-paper hover:text-ink sm:px-3"
              >
                {t('help.button')}
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-paper hover:text-ink"
              >
                {t('nav.signOut')}
              </button>
            </div>
          </div>
          {/* On a phone the site name gets its own line, so the logo and the
              language and sign-out buttons share the first. */}
          <p className="truncate text-sm font-medium text-ink-muted sm:hidden">
            {session.organization.name}
          </p>
          <TabRow label={session.organization.name}>
            <NavLink href="/">{t('nav.onSite')}</NavLink>
            {session.scheduling.enabled && firstLocation && (
              <NavLink href="/schedule">{t('nav.schedule')}</NavLink>
            )}
            <NavLink href="/visits">{t('nav.log')}</NavLink>
            {firstLocation && <NavLink href="/invites">{t('nav.invites')}</NavLink>}
            <NavLink href="/qr">{t('nav.qr')}</NavLink>
            {canEdit && <NavLink href="/setup">{t('nav.setup')}</NavLink>}
            {/* Owners and admins (decision 0026); only an owner changes anything (0022). */}
            {canEdit && billing?.enabled && <NavLink href="/billing">{t('nav.billing')}</NavLink>}
          </TabRow>
          {helpOpen && (
            <HelpPanel
              site={session.organization.name}
              onClose={() => {
                setHelpOpen(false);
                helpButton.current?.focus();
              }}
            />
          )}
        </div>
      </header>
      <main
        className={`${COLUMN} flex flex-1 flex-col gap-4 pt-5 pb-[max(2.5rem,env(safe-area-inset-bottom))] sm:gap-6 sm:pt-8`}
      >
        {/* A new site is told this by the getting-started panel; this is for a lapsed subscription. */}
        {billing &&
          !billing.qrActive &&
          billing.status !== null &&
          !(onQrPage && !billing.deletesOn) && (
            // A lapsed subscription is a real problem, so a firmer amber than the
            // new site's setup notice, but not an alarm.
            <div
              role="status"
              className="flex flex-wrap items-center justify-between gap-3 rounded-(--radius-control) border-2 border-notice-line bg-notice p-4 print:hidden"
            >
              {billing.deletesOn ? (
                <>
                  {/* The 30-day export window after cancelling (decision 0021). */}
                  <p>
                    {t('billing.deletesOn', {
                      date: new Intl.DateTimeFormat(language, {
                        dateStyle: 'long',
                      }).format(new Date(billing.deletesOn)),
                    })}
                  </p>
                  <Link
                    href="/visits"
                    className="font-semibold text-accent underline underline-offset-4"
                  >
                    {t('billing.downloadRecords')}
                  </Link>
                </>
              ) : (
                // Only a site's first subscription has a trial: a lapsed one chooses a plan.
                <p>{t(billing.trialAvailable ? 'billing.qrOff' : 'billing.lapsed')}</p>
              )}
              {isOwner ? (
                <Link
                  href="/billing"
                  className="font-semibold text-accent underline underline-offset-4"
                >
                  {t(billing.trialAvailable ? 'billing.qrOffAction' : 'billing.lapsedAction')}
                </Link>
              ) : (
                <p>{t('billing.askOwner')}</p>
              )}
            </div>
          )}
        <Switch>
          <Route path="/">
            <OnSitePage
              canEdit={canEdit}
              isOwner={isOwner}
              billing={billing}
              billingFailed={billingFailed}
              onRefreshBilling={refreshBilling}
              organizationName={session.organization.name}
              uploads={session.uploads}
              userId={session.user.id}
              locations={myLocations}
            />
          </Route>
          {session.scheduling.available && (
            <>
              <Route path="/schedule">
                <SchedulePage canEdit={canEdit} />
              </Route>
              <Route path="/schedule/poster">
                <SchedulePosterPage organizationName={session.organization.name} />
              </Route>
            </>
          )}
          <Route path="/roll-call">
            <RollCallPage
              userId={session.user.id}
              userName={session.user.name}
              locations={myLocations}
            />
          </Route>
          <Route path="/visits">
            <VisitLogPage canExport={canEdit} />
          </Route>
          <Route path="/invites">
            <InvitesPage />
          </Route>
          <Route path="/visits/:visitId">
            {(p) => (
              <VisitPage
                visitId={p.visitId}
                canEdit={canEdit}
                uploads={session.uploads}
                aiReading={session.aiReading}
              />
            )}
          </Route>
          <Route path="/qr">
            <QrPage billing={billing} canEdit={canEdit} isOwner={isOwner} kiosk={firstLocation} />
          </Route>
          <Route path="/billing">
            {/* Always routed, so the page shows "Loading…" rather than nothing while
                billing loads. Staff do not see billing (decision 0026): to On site. */}
            {!canEdit ? (
              <Redirect to="/" replace />
            ) : billing === null ? (
              <p>{t(billingFailed ? 'entry.loadFailed' : 'common.loading')}</p>
            ) : billing.enabled ? (
              <BillingPage billing={billing} canManage={isOwner} onRefresh={refreshBilling} />
            ) : (
              <p className="text-ink-muted">{t('billing.off')}</p>
            )}
          </Route>
          <Route path="/billing/cancel">
            {/* The owner's, while the plan runs and is not already set to end;
                anyone else, or a plan with nothing to cancel, back to Billing. */}
            {billing === null && !billingFailed ? (
              <p>{t('common.loading')}</p>
            ) : isOwner &&
              billing?.enabled &&
              billing.status !== null &&
              ['trialing', 'active', 'past_due'].includes(billing.status) &&
              !billing.cancelAtPeriodEnd ? (
              <CancelPage billing={billing} />
            ) : (
              <Redirect to="/billing" replace />
            )}
          </Route>
          <Route path="/billing/refund">
            {/* The 60-day full refund (decision 0080): the owner's alone. The
                page asks the server whether it can be had, and for how much. */}
            {billing === null && !billingFailed ? (
              <p>{t('common.loading')}</p>
            ) : isOwner && billing?.enabled ? (
              <RefundPage onRefresh={refreshBilling} />
            ) : (
              <Redirect to="/billing" replace />
            )}
          </Route>
          <Route path="/qr/:entryPointId/poster">
            {(p) => (
              <PosterPage
                entryPointId={p.entryPointId}
                organizationName={session.organization.name}
                billing={billing}
                onRefreshBilling={refreshBilling}
              />
            )}
          </Route>
          {canEdit && (
            <>
              <Route path="/setup">
                <SetupPage
                  organizationName={session.organization.name}
                  myRole={session.user.role}
                  scheduling={session.scheduling.available}
                  paperForms={session.paperFormDrafts}
                  aiReading={session.aiReading}
                  webhooks={session.webhooks}
                  chatAlerts={session.chatAlerts}
                  uploads={session.uploads}
                  locations={myLocations}
                />
              </Route>
              {/* Only while the server has the model key (decision 0083); off, no such page. */}
              {session.paperFormDrafts && (
                <>
                  <Route path="/setup/from-form">
                    <PaperFormStart uploads={session.uploads} />
                  </Route>
                  <Route path="/setup/from-form/:draftId">
                    {(p) => <PaperFormReview key={p.draftId} draftId={p.draftId} />}
                  </Route>
                </>
              )}
              {/* A paper sheet's names, beside the sheet (decision 0110). */}
              <Route path="/setup/paper-sheets/:sheetId">
                {(p) => (
                  <PaperSheetScanPage
                    key={p.sheetId}
                    sheetId={p.sheetId}
                    aiReading={session.aiReading}
                  />
                )}
              </Route>
              <Route path="/setup/procedure">
                <ProcedurePage />
              </Route>
              <Route path="/setup/pack-update">
                <PackUpdatePage />
              </Route>
              <Route path="/setup/types/:typeId">
                {(p) => <TypeEditor key={p.typeId} typeId={p.typeId} />}
              </Route>
              <Route path="/setup/agreements/new">
                <AgreementEditor agreementId={null} />
              </Route>
              <Route path="/setup/agreements/:agreementId">
                {(p) => <AgreementEditor key={p.agreementId} agreementId={p.agreementId} />}
              </Route>
            </>
          )}
          {/* Last: any address no route above knows says so, rather than showing nothing. */}
          <Route>
            <StaffNotFound />
          </Route>
        </Switch>
      </main>
    </div>
  );
}

function StaffNotFound() {
  const { t } = useStaffI18n();
  return (
    <>
      <PageTitle title={t('staff.notFound')} />
      <Link href="/" className="self-start font-semibold text-accent underline underline-offset-4">
        {t('staff.notFound.back')}
      </Link>
    </>
  );
}
