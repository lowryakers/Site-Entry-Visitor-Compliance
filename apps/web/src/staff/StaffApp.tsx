// The site's own app, loaded only after a staff member opens it, so none of it
// is downloaded by a visitor scanning a QR code.
import type { BillingState, SessionInfo } from '@app/shared';
import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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

function NavLink({
  href,
  children,
  row = false,
}: {
  href: string;
  children: ReactNode;
  /** A row of the phone menu (the site's menu rows) rather than a tab. */
  row?: boolean;
}) {
  const [active] = useRoute(href === '/' ? '/' : `${href}/*?`);
  // The current tab is a filled Deep Teal pill in bold, not just a different colour.
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className={
        row
          ? "flex min-h-14 items-center justify-between gap-3 rounded-[1.125rem] border border-line bg-paper px-5 font-display text-xl font-medium tracking-[-0.015em] text-ink after:size-2.5 after:shrink-0 after:rotate-45 after:border-t-2 after:border-r-2 after:border-current after:content-[''] hover:bg-page-2 active:bg-line aria-[current=page]:border-accent aria-[current=page]:bg-accent aria-[current=page]:text-accent-ink"
          : 'flex min-h-(--spacing-touch) shrink-0 items-center rounded-full px-4 text-[0.9375rem] font-semibold whitespace-nowrap text-ink-muted hover:bg-ink/6 hover:text-ink active:bg-ink/12 aria-[current=page]:bg-accent aria-[current=page]:text-accent-ink'
      }
    >
      {children}
    </Link>
  );
}

/**
 * The tabs, on screens wider than 820px: one row that wraps. At 820px and under
 * they are the menu's rows instead (StaffMenu), as on the public site.
 */
function TabRow({ label, children }: { label: string; children: ReactNode }) {
  return (
    <nav aria-label={label} className="-mx-1 flex flex-wrap gap-1 max-[820px]:hidden">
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
  // The phone menu (820px and under): closed on every new page, by Escape
  // (focus back on its button) and by a tap outside the header.
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const header = useRef<HTMLElement>(null);
  const [path] = useLocation();
  const [menuPath, setMenuPath] = useState(path);
  if (menuPath !== path) {
    setMenuPath(path);
    setMenuOpen(false);
  }
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    const onPointer = (e: PointerEvent) => {
      if (!header.current?.contains(e.target as Node)) setMenuOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onPointer);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onPointer);
    };
  }, [menuOpen]);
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

  // Loading: already on the warm page, so the app does not flash white.
  if (!session)
    return (
      <div className="staff-shell min-h-dvh">
        <Screen title={t('common.loading')} />
      </div>
    );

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
      <header
        ref={header}
        className="relative z-20 border-b border-ink/6 bg-page/95 pt-[env(safe-area-inset-top)] print:hidden"
      >
        <div className={`${COLUMN} flex flex-col gap-2 py-2 min-[821px]:gap-3 min-[821px]:pt-3`}>
          <div className="flex min-h-14 items-center justify-between gap-x-3">
            <div className="flex min-w-0 items-center gap-3">
              {/* Entrisa's mark and wordmark first, as on the site; the customer's own site name beside it, quieter. */}
              <Link href="/" className="flex min-h-11 shrink-0 items-center">
                <EntrisaLogo variant="horizontal-deep-teal" height={30} />
              </Link>
              <span aria-hidden className="hidden h-6 w-px shrink-0 bg-line sm:block" />
              <p className="hidden min-w-0 truncate text-sm font-semibold text-ink-muted sm:block">
                {session.organization.name}
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <LanguageToggle />
              <button
                ref={helpButton}
                type="button"
                aria-expanded={helpOpen}
                aria-controls={HELP_PANEL_ID}
                onClick={() => {
                  setHelpOpen(!helpOpen);
                }}
                className="min-h-(--spacing-touch) rounded-full px-3.5 text-sm font-semibold text-ink-muted hover:bg-ink/6 hover:text-ink max-[820px]:hidden"
              >
                {t('help.button')}
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                className="min-h-(--spacing-touch) rounded-full px-3.5 text-sm font-semibold text-ink-muted hover:bg-ink/6 hover:text-ink max-[820px]:hidden"
              >
                {t('nav.signOut')}
              </button>
              {/* 820px and under: the site's menu button (decision 0117). */}
              <button
                ref={menuButton}
                type="button"
                data-staff-menu-button
                aria-expanded={menuOpen}
                aria-controls="staff-menu"
                aria-label={t('nav.menu')}
                onClick={() => {
                  setMenuOpen(!menuOpen);
                }}
                className="ml-1 flex size-12 items-center justify-center rounded-full border border-field bg-paper text-ink hover:bg-page-2 aria-expanded:bg-page-2 min-[821px]:hidden"
              >
                <svg
                  aria-hidden="true"
                  width="24"
                  height="24"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                >
                  <path d={menuOpen ? 'M6 6l12 12M18 6L6 18' : 'M4 7h16M4 12h16M4 17h16'} />
                </svg>
              </button>
            </div>
          </div>
          {/* On a phone the site name gets its own line, so the logo and the
              language and menu buttons share the first. */}
          <p className="-mt-1 truncate text-sm font-semibold text-ink-muted sm:hidden">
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
                // Back to the button that opened it: the header's, or on a phone the menu's.
                (helpButton.current?.offsetParent
                  ? helpButton.current
                  : menuButton.current
                )?.focus();
              }}
            />
          )}
        </div>
        {/* The phone menu (820px and under): the tabs as the site's menu rows, then
            Help and Sign out. Fades and slides in (app.css .staff-menu). */}
        <div
          id="staff-menu"
          data-open={menuOpen || undefined}
          className="staff-menu absolute inset-x-0 top-full max-h-[calc(100dvh-100%)] overflow-y-auto border-b border-line bg-page shadow-lift min-[821px]:hidden"
        >
          <div className={`${COLUMN} flex flex-col gap-2.5 pt-3 pb-5`}>
            {/* A row closes the menu, the one for this page too (no new page to close it). */}
            <nav
              aria-label={session.organization.name}
              className="grid gap-2.5"
              onClick={(e) => {
                if ((e.target as HTMLElement).closest('a')) setMenuOpen(false);
              }}
            >
              <NavLink href="/" row>
                {t('nav.onSite')}
              </NavLink>
              {session.scheduling.enabled && firstLocation && (
                <NavLink href="/schedule" row>
                  {t('nav.schedule')}
                </NavLink>
              )}
              <NavLink href="/visits" row>
                {t('nav.log')}
              </NavLink>
              {firstLocation && (
                <NavLink href="/invites" row>
                  {t('nav.invites')}
                </NavLink>
              )}
              <NavLink href="/qr" row>
                {t('nav.qr')}
              </NavLink>
              {canEdit && (
                <NavLink href="/setup" row>
                  {t('nav.setup')}
                </NavLink>
              )}
              {/* Owners and admins (decision 0026); only an owner changes anything (0022). */}
              {canEdit && billing?.enabled && (
                <NavLink href="/billing" row>
                  {t('nav.billing')}
                </NavLink>
              )}
            </nav>
            <div className="mt-1 flex flex-wrap gap-2 border-t border-line pt-3">
              <button
                type="button"
                aria-expanded={helpOpen}
                aria-controls={HELP_PANEL_ID}
                onClick={() => {
                  setMenuOpen(false);
                  setHelpOpen(!helpOpen);
                }}
                className="btn btn-secondary flex-1"
              >
                {t('help.button')}
              </button>
              <button
                type="button"
                onClick={() => void signOut()}
                className="btn btn-secondary flex-1"
              >
                {t('nav.signOut')}
              </button>
            </div>
          </div>
        </div>
      </header>
      {/* While the phone menu is open the page behind it is inert: nothing half
          covered by the menu can be tapped or focused (a tap there closes the menu). */}
      <main
        inert={menuOpen}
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
