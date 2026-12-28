// The pages a link in an email or on a poster opens, other than the visitor
// check-in: the booking pages (decision 0047), the auditor's page (decision
// 0082) the invite page (decision 0088) and the safety video's watch page (decision 0089). The first download only knows these paths exist; this small file
// routes them, and each page is its own download, fetched when opened.
import { lazy, Suspense, type ReactNode } from 'react';
import { Route, Switch } from 'wouter';
import { useI18n } from '../i18n/i18n.tsx';
import { Screen } from '../ui/ui.tsx';
import { LinkScreen } from './LinkScreen.tsx';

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
// The site's safety video on the visitor's own phone, from the gate's code (decision 0089).
const TicketWatchPage = lazy(() =>
  import('../entry/SafetyVideo.tsx').then((m) => ({ default: m.TicketWatchPage })),
);
// A contractor's new certificate, from the expiry email's link (decision 0099).
const CertificatePage = lazy(() =>
  import('../certificate/CertificatePage.tsx').then((m) => ({ default: m.CertificatePage })),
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
      <Route path="/w/:token">
        {(params) => loading(<TicketWatchPage token={params.token} />)}
      </Route>
      {/* The token leaves the address bar once read; the page keeps it. */}
      <Route path="/c/:token?">
        {(params) => loading(<CertificatePage token={params.token} />)}
      </Route>
      <Route path="/i/:token?">{(params) => loading(<InvitePage token={params.token} />)}</Route>
      <Route>
        <LinkScreen title={t('notFound.title')} />
      </Route>
    </Switch>
  );
}
