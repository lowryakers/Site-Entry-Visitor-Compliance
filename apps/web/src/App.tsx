import { lazy, Suspense } from 'react';
import { Link, Route, Switch } from 'wouter';
import { EntryPage, passPage } from './entry/EntryPage.tsx';
import { useI18n } from './i18n/i18n.tsx';
import { Screen } from './ui/ui.tsx';

/** The front door for a site's owner: start a trial, or sign in. Visitors arrive by QR link instead. */
function Home() {
  const { t } = useI18n();
  return (
    <Screen
      title={t('app.name')}
      footer={
        <>
          <Link
            href="/signup"
            className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) bg-accent px-5 text-base font-semibold text-accent-ink hover:brightness-110"
          >
            {t('home.signup')}
          </Link>
          <Link
            href="/login"
            className="flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-line bg-paper px-5 text-base font-semibold text-ink hover:bg-surface"
          >
            {t('home.login')}
          </Link>
        </>
      }
    >
      <p className="text-lg leading-relaxed text-ink-muted">{t('app.tagline')}</p>
    </Screen>
  );
}

// Staff and account screens are a separate download, so a visitor's phone,
// opening a QR link, never fetches them.
/** The pass, fetched when needed (a sign-in prefetches it). */
const PassPage = passPage.Component;
const StaffApp = lazy(() => import('./staff/StaffApp.tsx'));
const SignUpPage = lazy(() =>
  import('./account/AccountPages.tsx').then((m) => ({ default: m.SignUpPage })),
);
const LoginPage = lazy(() =>
  import('./account/AccountPages.tsx').then((m) => ({ default: m.LoginPage })),
);
// Sign-up's "See what visitors will see" (decision 0078): with the account screens.
const PackPreviewPage = lazy(() =>
  import('./account/PackPreviewPage.tsx').then((m) => ({ default: m.PackPreviewPage })),
);
const AuthPage = lazy(() =>
  import('./account/AccountPages.tsx').then((m) => ({ default: m.AuthPage })),
);

// The pages a link opens (bookings, decision 0047; the auditor's, decision 0082;
// invites, decision 0088), and "Page not found": one small router, fetched only on those paths;
// each page its own download.
const LinkPages = lazy(() => import('./links/LinkPages.tsx'));

/** Shown at once while a screen's code downloads, so a slow connection never looks like a blank page. */
/** While a screen's own code downloads (staff, account, booking): said, not only shown. */
function Loading() {
  const { t } = useI18n();
  return (
    <Screen title={t('common.loading')}>
      <p role="status" className="sr-only">
        {t('common.loading')}
      </p>
    </Screen>
  );
}

export function App() {
  return (
    <Switch>
      <Route path="/">
        <Home />
      </Route>
      <Route path="/e/:entryToken/pass/:passToken">
        {(params) => <PassPage entryToken={params.entryToken} passToken={params.passToken} />}
      </Route>
      <Route path="/signup">
        <Suspense fallback={<Loading />}>
          <SignUpPage />
        </Suspense>
      </Route>
      <Route path="/packs/:packId/preview">
        {(params) => (
          <Suspense fallback={<Loading />}>
            <PackPreviewPage packId={params.packId} />
          </Suspense>
        )}
      </Route>
      <Route path="/login">
        <Suspense fallback={<Loading />}>
          <LoginPage />
        </Suspense>
      </Route>
      <Route path="/auth/:token">
        {(params) => (
          <Suspense fallback={<Loading />}>
            <AuthPage token={params.token} />
          </Suspense>
        )}
      </Route>
      <Route path="/app" nest>
        <Suspense fallback={<Loading />}>
          <StaffApp />
        </Suspense>
      </Route>
      <Route path="/e/:entryToken">
        {(params) => <EntryPage key={params.entryToken} entryToken={params.entryToken} />}
      </Route>
      {/* Bookings, invites, and "Page not found" for anything else. */}
      <Route>
        <Suspense fallback={<Loading />}>
          <LinkPages />
        </Suspense>
      </Route>
    </Switch>
  );
}
