// The site's own app, loaded only after a staff member opens it, so none of it
// is downloaded by a visitor scanning a QR code.
import type { BillingState, SessionInfo } from '@app/shared';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, Route, Switch, useLocation, useRoute } from 'wouter';
import { api, ApiError } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Screen, LanguageToggle } from '../ui/ui.tsx';
import { BillingPage } from './BillingPage.tsx';
import { OnSitePage } from './OnSitePage.tsx';
import { PosterPage } from './PosterPage.tsx';
import { AgreementEditor } from './setup/AgreementEditor.tsx';
import { SetupPage } from './setup/SetupPage.tsx';
import { TypeEditor } from './setup/TypeEditor.tsx';
import { QrPage } from './QrPage.tsx';
import { RollCallPage } from './RollCallPage.tsx';
import { VisitLogPage } from './VisitLogPage.tsx';
import { VisitPage } from './VisitPage.tsx';

function NavLink({ href, children }: { href: string; children: ReactNode }) {
  const [active] = useRoute(href === '/' ? '/' : `${href}/*?`);
  return (
    <Link
      href={href}
      aria-current={active ? 'page' : undefined}
      className="flex min-h-(--spacing-touch) items-center rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface aria-[current=page]:bg-accent/10 aria-[current=page]:text-accent"
    >
      {children}
    </Link>
  );
}

export default function StaffApp() {
  const { t, language } = useStaffI18n();
  const [, navigate] = useLocation();
  const [session, setSession] = useState<SessionInfo | null>(null);
  const [billing, setBilling] = useState<BillingState | null>(null);
  const [billingFailed, setBillingFailed] = useState(false);

  useEffect(() => {
    api.me().then(
      (s) => {
        setSession(s);
        // Billing state decides the banner and the Billing link; without it the app still works.
        api.billing().then(setBilling, () => {
          setBilling(null);
          setBillingFailed(true);
        });
      },
      (e: unknown) => {
        if (e instanceof ApiError && e.code === 'unauthorized')
          navigate('~/login', { replace: true });
      },
    );
  }, [navigate]);

  if (!session) return <Screen title={t('common.loading')} />;

  // Changing questions and agreements is for owners and admins (the API enforces it too).
  const canEdit = session.user.role === 'owner' || session.user.role === 'admin';
  // Billing is the owner's alone (decision 0022); the API enforces it too.
  const isOwner = session.user.role === 'owner';

  const signOut = async () => {
    await api.logout().catch(() => undefined);
    navigate('~/login', { replace: true });
  };

  return (
    <div className="mx-auto flex min-h-dvh max-w-3xl flex-col px-5 pt-[max(1rem,env(safe-area-inset-top))] pb-8">
      <header className="flex flex-wrap items-center justify-between gap-2 print:hidden">
        <p className="min-w-0 truncate font-semibold">{session.organization.name}</p>
        <div className="flex items-center">
          <LanguageToggle />
          <button
            type="button"
            onClick={() => void signOut()}
            className="min-h-(--spacing-touch) rounded-(--radius-control) px-3 text-sm font-medium text-ink-muted hover:bg-surface"
          >
            {t('nav.signOut')}
          </button>
        </div>
      </header>
      <nav
        aria-label={session.organization.name}
        className="-mx-3 flex flex-wrap gap-1 py-2 print:hidden"
      >
        <NavLink href="/">{t('nav.onSite')}</NavLink>
        <NavLink href="/visits">{t('nav.log')}</NavLink>
        <NavLink href="/qr">{t('nav.qr')}</NavLink>
        {canEdit && <NavLink href="/setup">{t('nav.setup')}</NavLink>}
        {billing?.enabled && <NavLink href="/billing">{t('nav.billing')}</NavLink>}
      </nav>
      <main className="flex flex-1 flex-col gap-5 pt-2">
        {/* A new site is told this by the getting-started panel; this is for a lapsed subscription. */}
        {billing && !billing.qrActive && billing.status !== null && (
          <div
            role="status"
            className="flex flex-wrap items-center justify-between gap-3 rounded-(--radius-control) border border-danger/40 bg-danger/5 p-4 print:hidden"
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
                <Link href="/visits" className="font-semibold text-accent">
                  {t('billing.downloadRecords')}
                </Link>
              </>
            ) : (
              <p>{t('billing.qrOff')}</p>
            )}
            {isOwner && (
              <Link href="/billing" className="font-semibold text-accent">
                {t('billing.qrOffAction')}
              </Link>
            )}
          </div>
        )}
        <Switch>
          <Route path="/">
            <OnSitePage
              canEdit={canEdit}
              billing={billing}
              organizationName={session.organization.name}
            />
          </Route>
          <Route path="/roll-call">
            <RollCallPage />
          </Route>
          <Route path="/visits">
            <VisitLogPage canExport={canEdit} />
          </Route>
          <Route path="/visits/:visitId">{(p) => <VisitPage visitId={p.visitId} />}</Route>
          <Route path="/qr">
            <QrPage billing={billing} canEdit={canEdit} />
          </Route>
          <Route path="/billing">
            {/* Always routed, so the page shows "Loading…" rather than nothing while billing loads. */}
            {billing === null ? (
              <p>{t(billingFailed ? 'entry.loadFailed' : 'common.loading')}</p>
            ) : billing.enabled ? (
              <BillingPage billing={billing} canManage={isOwner} />
            ) : (
              <p className="text-ink-muted">{t('billing.off')}</p>
            )}
          </Route>
          <Route path="/qr/:entryPointId/poster">
            {(p) => (
              <PosterPage
                entryPointId={p.entryPointId}
                organizationName={session.organization.name}
              />
            )}
          </Route>
          {canEdit && (
            <>
              <Route path="/setup">
                <SetupPage
                  organizationName={session.organization.name}
                  myRole={session.user.role}
                />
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
        </Switch>
      </main>
    </div>
  );
}
