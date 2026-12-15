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

// The booking pages (decision 0047): their own download, like the staff screens.
const BookPage = lazy(() =>
  import('./booking/BookingApp.tsx').then((m) => ({ default: m.BookPage })),
);
const ManagePage = lazy(() =>
  import('./booking/BookingApp.tsx').then((m) => ({ default: m.ManagePage })),
);
const DetailsPage = lazy(() =>
  import('./booking/BookingApp.tsx').then((m) => ({ default: m.DetailsPage })),
);

// The auditor's page (decision 0082): its own download too.
const AuditorPage = lazy(() =>
  import('./auditor/AuditorPage.tsx').then((m) => ({ default: m.AuditorPage })),
);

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

function NotFound() {
  const { t } = useI18n();
  return <Screen title={t('notFound.title')} />;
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
      <Route path="/book/:pageToken">
        {(params) => (
          <Suspense fallback={<Loading />}>
            <BookPage pageToken={params.pageToken} />
          </Suspense>
        )}
      </Route>
      {/* The token leaves the address bar once read; the page keeps it. */}
      <Route path="/bookings/manage/:token?">
        {(params) => (
          <Suspense fallback={<Loading />}>
            <ManagePage token={params.token} />
          </Suspense>
        )}
      </Route>
      <Route path="/bookings/details/:token?">
        {(params) => (
          <Suspense fallback={<Loading />}>
            <DetailsPage token={params.token} />
          </Suspense>
        )}
      </Route>
      <Route path="/auditor/:token">
        {(params) => (
          <Suspense fallback={<Loading />}>
            <AuditorPage key={params.token} token={params.token} />
          </Suspense>
        )}
      </Route>
      <Route path="/e/:entryToken">
        {(params) => <EntryPage key={params.entryToken} entryToken={params.entryToken} />}
      </Route>
      <Route>
        <NotFound />
      </Route>
    </Switch>
  );
}
