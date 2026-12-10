// The site's subscription: start the free trial (card in Stripe's own checkout),
// see where it stands, and manage card, plan or cancellation in Stripe's portal.
import type { BillingState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { formatDateTime } from './format.ts';
import { Badge, PageTitle } from './parts.tsx';

const CARD =
  'flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6';

/** Statuses in which the plan is running (the API's own list). */
const LIVE = new Set(['trialing', 'active', 'past_due']);
/** Statuses in which the plan has ended (the API's own list). */
const ENDED = new Set(['canceled', 'incomplete_expired']);
/** After cancelling in Stripe's portal: read billing again this often, this many times. */
const RECHECK_MS = 2000;
const RECHECKS = 5;

export function BillingPage({
  billing,
  canManage,
  onRefresh,
}: {
  billing: BillingState;
  canManage: boolean;
  /** Reads billing again; the page shows what comes back. */
  onRefresh: () => Promise<unknown>;
}) {
  const { t, language } = useStaffI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const query = new URLSearchParams(window.location.search);
  const justStarted = query.has('started');
  // Back from Stripe's cancel page (decision 0037), read once: the address is
  // then cleaned, so a reload does not show the notice again.
  const [justCancelled] = useState(() => query.has('cancelled'));
  const [rechecks, setRechecks] = useState(0);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('cancelled')) return;
    url.searchParams.delete('cancelled');
    window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  }, []);

  // Stripe's webhook can land a moment after the portal sends the owner back,
  // or while the tab was in the background: read billing again when the tab
  // comes back, and a few times after a cancellation until it shows.
  useEffect(() => {
    const again = () => {
      if (document.visibilityState === 'visible') void onRefresh();
    };
    window.addEventListener('focus', again);
    document.addEventListener('visibilitychange', again);
    return () => {
      window.removeEventListener('focus', again);
      document.removeEventListener('visibilitychange', again);
    };
  }, [onRefresh]);
  const ended = billing.status !== null && ENDED.has(billing.status);
  const cancelShows = billing.cancelAtPeriodEnd || ended;
  const waitingForCancel = justCancelled && !cancelShows && rechecks < RECHECKS;
  useEffect(() => {
    if (!waitingForCancel) return;
    const timer = window.setTimeout(
      () => {
        void onRefresh().finally(() => {
          setRechecks((n) => n + 1);
        });
      },
      rechecks === 0 ? 0 : RECHECK_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [waitingForCancel, rechecks, onRefresh]);
  const date = (iso: string) => formatDateTime(language, iso).replace(/,? \d{1,2}:\d{2}.*$/, '');

  // A payment step that fails says so in its own words, with where to get help.
  const go = async (
    work: () => Promise<{ url: string }>,
    failed: 'billing.checkoutFailed' | 'billing.portalFailed',
  ) => {
    setBusy(true);
    setError(null);
    try {
      window.location.assign((await work()).url);
    } catch {
      setError(t(failed, { email: COMPANY.email }));
      setBusy(false);
    }
  };

  const hasSubscription = billing.status !== null;
  const needsPlan = !billing.qrActive;
  // A scheduled cancellation: the date it takes effect, and no charge (decision 0037).
  // A plan that has already ended says so in its status line instead.
  const endsOn =
    billing.cancelAtPeriodEnd && !ended
      ? (billing.cancelAt ?? billing.trialEnd ?? billing.currentPeriodEnd)
      : null;
  const canCancel =
    canManage && billing.status !== null && LIVE.has(billing.status) && !billing.cancelAtPeriodEnd;

  return (
    <>
      <PageTitle title={t('billing.title')} />
      {/* Admins read billing (decision 0026); what they cannot do comes first. */}
      {!canManage && <Notice>{t('billing.ownerOnly')}</Notice>}
      {justStarted && needsPlan && <Notice>{t('billing.started')}</Notice>}
      {/* Stripe's cancel page comes back here whether the owner cancelled or
          redeemed an offer (decision 0038): say only what billing shows. */}
      {justCancelled && (
        <Notice>
          {cancelShows
            ? t('billing.cancelled')
            : waitingForCancel
              ? t('billing.checking')
              : t('billing.stillActive')}
        </Notice>
      )}
      {error && <Notice tone="warning">{error}</Notice>}

      {hasSubscription && billing.status && (
        <section className={`${CARD} gap-1 tabular-nums`}>
          {billing.plan && (
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 font-semibold">
              <span>
                {t(`billing.plan.${billing.plan}`)} ·{' '}
                {t(`billing.${billing.plan}`, { price: PRICES[billing.plan] })}
              </span>
              {billing.plan === 'yearly' && <Badge>{t('billing.twoMonthsFree')}</Badge>}
            </p>
          )}
          <p>
            {billing.status === 'trialing' && billing.trialEnd
              ? t('billing.status.trialing', { date: date(billing.trialEnd) })
              : t(`billing.status.${billing.status}`)}
          </p>
          {billing.cancelAtPeriodEnd || ended
            ? endsOn && (
                <p className="text-sm text-ink-muted">
                  {t('billing.endsNoCharge', { date: date(endsOn) })}
                </p>
              )
            : billing.status === 'trialing'
              ? billing.trialEnd &&
                billing.plan && (
                  <p className="text-sm text-ink-muted">
                    {t('billing.firstCharge', {
                      price: PRICES[billing.plan],
                      date: date(billing.trialEnd),
                    })}
                  </p>
                )
              : billing.currentPeriodEnd && (
                  <p className="text-sm text-ink-muted">
                    {t('billing.renews', { date: date(billing.currentPeriodEnd) })}
                  </p>
                )}
        </section>
      )}

      {needsPlan && canManage && (
        <section className="flex flex-col gap-3">
          <p>
            {billing.trialAvailable
              ? t('billing.trialHint', { days: TRIAL_DAYS })
              : t('billing.noTrialHint')}
          </p>
          <p className="text-ink-muted">{t('billing.included')}</p>
          {/* Same height, buttons on one line, at every width. */}
          <div className="grid items-stretch gap-4 sm:grid-cols-2">
            {(['monthly', 'yearly'] as const).map((plan) => (
              <div key={plan} className={`${CARD} h-full`}>
                <p className="text-lg font-semibold tabular-nums">
                  {t(`billing.${plan}`, { price: PRICES[plan] })}
                </p>
                {plan === 'yearly' && (
                  <p>
                    <Badge>{t('billing.twoMonthsFree')}</Badge>
                  </p>
                )}
                <div className="mt-auto pt-2">
                  <Button
                    variant={plan === 'monthly' ? 'primary' : 'secondary'}
                    disabled={busy}
                    onClick={() =>
                      void go(() => api.checkout({ plan, language }), 'billing.checkoutFailed')
                    }
                  >
                    {billing.trialAvailable
                      ? t(plan === 'monthly' ? 'billing.startMonthly' : 'billing.startYearly', {
                          price: PRICES[plan],
                        })
                      : t(
                          plan === 'monthly'
                            ? 'billing.subscribeMonthly'
                            : 'billing.subscribeYearly',
                        )}
                  </Button>
                </div>
              </div>
            ))}
          </div>
          {billing.trialAvailable && (
            <p className="text-sm text-ink-muted">{t('billing.cardOnStripe')}</p>
          )}
        </section>
      )}

      {hasSubscription && canManage && (
        <Button
          variant="secondary"
          disabled={busy}
          onClick={() => void go(() => api.billingPortal(), 'billing.portalFailed')}
        >
          {t('billing.manage')}
        </Button>
      )}
      {hasSubscription && canManage && (
        <p className="text-sm text-ink-muted">{t('billing.manageHint')}</p>
      )}
      {canCancel && (
        // Under the manage button and its note (which says "the button above"):
        // first the reason step, then Stripe's cancel page (decision 0038).
        <Link
          href="/billing/cancel"
          className="flex min-h-(--spacing-touch) items-center self-center px-2 font-medium text-accent underline underline-offset-4 hover:text-accent-strong"
        >
          {t('billing.cancel')}
        </Link>
      )}
    </>
  );
}
