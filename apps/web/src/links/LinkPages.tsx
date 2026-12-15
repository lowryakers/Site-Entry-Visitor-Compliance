// The pages a link in an email or on a poster opens, other than the visitor
// check-in: the booking pages (decision 0047), the auditor's page (decision
// 0082) and the invite page (decision 0088). The first download only knows these paths exist; this small file
// routes them, and each page is its own download, fetched when opened.
import { lazy, Suspense, type ReactNode } from 'react';
import { Route, Switch } from 'wouter';
import { useI18n } from '../i18n/i18n.tsx';
import { Screen } from '../ui/ui.tsx';

const BookPage = lazy(() =>
  import('../booking/BookingApp.tsx').then((m) => ({ default: m.BookPage })),
);
const ManagePage = lazy(() =>
  import('../booking/BookingApp.tsx').then((m) => ({ default: m.ManagePage })),
);
const DetailsPage = lazy(() =>
  import('../booking/BookingApp.tsx').then((m) => ({ default: m.DetailsPage })),
);
const AuditorPage = lazy(() =>
  import('../auditor/AuditorPage.tsx').then((m) => ({ default: m.AuditorPage })),
);
const InvitePage = lazy(() =>
  import('../invite/InviteApp.tsx').then((m) => ({ default: m.InvitePage })),
);

/** While a page's own code downloads: said, not only shown. */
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

const loading = (page: ReactNode) => <Suspense fallback={<Loading />}>{page}</Suspense>;

export default function LinkPages() {
  const { t } = useI18n();
  return (
    <Switch>
      <Route path="/book/:pageToken">
        {(params) => loading(<BookPage pageToken={params.pageToken} />)}
      </Route>
      {/* The token leaves the address bar once read; the page keeps it. */}
      <Route path="/bookings/manage/:token?">
        {(params) => loading(<ManagePage token={params.token} />)}
      </Route>
      <Route path="/bookings/details/:token?">
        {(params) => loading(<DetailsPage token={params.token} />)}
      </Route>
      <Route path="/auditor/:token">
        {(params) => loading(<AuditorPage key={params.token} token={params.token} />)}
      </Route>
      <Route path="/i/:token?">{(params) => loading(<InvitePage token={params.token} />)}</Route>
      <Route>
        <Screen title={t('notFound.title')} />
      </Route>
    </Switch>
  );
}
