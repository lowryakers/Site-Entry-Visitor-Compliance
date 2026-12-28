// The site's subscription: start the free trial (card in Stripe's own checkout),
// see where it stands, manage card, invoices and plan in Stripe's portal, keep a
// plan set to end, and cancel through the reason step (decisions 0038, 0041).
import type { BillingState, GuaranteeState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { planPrice, PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { useEffect, useState } from 'react';
import { Link } from 'wouter';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { formatDateTime, siteDay } from './format.ts';
import { Badge, Card, PageTitle } from './parts.tsx';
import { forgetCheckoutFrom } from './checkout-from-start.ts';
import { useRechecks } from './rechecks.ts';
import { discountAtTrialEnd, discountLine } from './billing-discount.ts';

/**
 * One spacing scale, on 4px steps: sections 16px apart on a phone and 24px from
 * 640px (the staff app's own gaps), a line and its button 12px, a button and
 * its note 8px, lines of one fact 4px. One reading column, so a line of text
 * never runs the width of a desktop.
 */
const COLUMN = 'flex w-full max-w-2xl flex-col gap-4 sm:gap-6';
/** A button that is the width of the phone, and of its words from 640px. */
const ACTION = 'w-full sm:w-auto sm:min-w-72';

/** Statuses in which the plan is running (the API's own list). */
const LIVE = new Set(['trialing', 'active', 'past_due']);
/** Statuses in which the plan has ended (the API's own list). */
const ENDED = new Set(['canceled', 'incomplete_expired']);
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
  // Back from the plain "manage" portal by its "Return to Entrisa" link (decision 0041).
  const [backFromPortal] = useState(() => query.get('returned') === 'portal');
  // "Keep my plan" was pressed and Stripe took the cancellation off.
  const [kept, setKept] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has('cancelled') && !url.searchParams.has('returned')) return;
    url.searchParams.delete('cancelled');
    url.searchParams.delete('returned');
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
  const live = billing.status !== null && LIVE.has(billing.status);
  const cancelShows = billing.cancelAtPeriodEnd || ended;
  const { waiting: waitingForCancel } = useRechecks(justCancelled, cancelShows, onRefresh);
  const keeping = useRechecks(kept, !billing.cancelAtPeriodEnd, onRefresh);
  // From the portal, whatever changed there: read again a few times, saying what billing shows.
  useRechecks(backFromPortal, false, onRefresh);
  // The 60-day full refund (decision 0080): the server says whether it can be
  // asked for, and until when. Never during a trial: nothing has been paid.
  const [refundOffer, setRefundOffer] = useState<GuaranteeState | null>(null);
  const mayAskRefund = canManage && billing.status !== null && billing.status !== 'trialing';
  useEffect(() => {
    if (!mayAskRefund) return;
    let current = true;
    staffApi.billingGuarantee().then(
      (offer) => {
        if (current) setRefundOffer(offer);
      },
      () => undefined,
    );
    return () => {
      current = false;
    };
  }, [mayAskRefund, billing.status]);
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
  const canCancel = canManage && live && !billing.cancelAtPeriodEnd;
  // A live plan set to end: keep it here, without Stripe's portal (decision 0041).
  const canKeep = canManage && live && billing.cancelAtPeriodEnd;
  const keep = async () => {
    setBusy(true);
    setError(null);
    try {
      await staffApi.billingResume();
      setKept(true);
      await onRefresh();
    } catch {
      setError(t('billing.keepFailed', { email: COMPANY.email }));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={COLUMN}>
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
      {kept && (
        <Notice>
          {!billing.cancelAtPeriodEnd
            ? t('billing.kept')
            : keeping.waiting
              ? t('billing.checking')
              : t('billing.stillActive')}
        </Notice>
      )}
      {backFromPortal && !kept && !justCancelled && (endsOn || (live && !cancelShows)) && (
        <Notice>
          {endsOn ? t('billing.endsNoCharge', { date: date(endsOn) }) : t('billing.active')}
        </Notice>
      )}
      {error && <Notice tone="warning">{error}</Notice>}

      {hasSubscription && billing.status && (
        <Card className="tabular-nums">
          <div className="flex flex-col gap-1">
            {billing.plan && (
              <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-lg font-semibold">
                <span>
                  {t(`billing.plan.${billing.plan}`)} ·{' '}
                  {t(`billing.${billing.plan}`, {
                    // The site's own price: an earlier one stays (decision 0067).
                    price: planPrice(billing.plan, billing.priceCents),
                  })}
                </span>
                {billing.plan === 'yearly' && <Badge>{t('billing.twoMonthsFree')}</Badge>}
              </p>
            )}
            {/* A promotion code or coupon (decision 0104): said next to the price, never folded into it. */}
            {billing.discount && (
              <p className="font-semibold text-accent-strong">
                {discountLine(t, language, billing.discount, date)}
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
                      {t(
                        {
                          covered: 'billing.firstChargeCovered' as const,
                          less: 'billing.firstChargeDiscounted' as const,
                          none: 'billing.firstCharge' as const,
                        }[discountAtTrialEnd(billing) ?? 'none'],
                        {
                          price: planPrice(billing.plan, billing.priceCents),
                          date: date(billing.trialEnd),
                        },
                      )}
                    </p>
                  )
                : billing.currentPeriodEnd && (
                    <p className="text-sm text-ink-muted">
                      {t('billing.renews', { date: date(billing.currentPeriodEnd) })}
                    </p>
                  )}
          </div>
        </Card>
      )}

      {mayAskRefund && refundOffer?.state === 'eligible' && (
        <section className="flex flex-col gap-3">
          <p>
            {t('billing.refundLine', {
              date: siteDay(language, refundOffer.refundBy, refundOffer.timeZone),
            })}
          </p>
          <Link href="/billing/refund" className={`btn btn-secondary ${ACTION} sm:self-start`}>
            {t('billing.refundButton')}
          </Link>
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
              <Card key={plan} className="h-full">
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
                    // The screen's one "start" action is orange; the other plan is a choice beside it.
                    variant={plan === 'monthly' ? 'cta' : 'secondary'}
                    disabled={busy}
                    onClick={() => {
                      // Started here, so it comes back here (decision 0056).
                      forgetCheckoutFrom();
                      void go(
                        () => staffApi.checkout({ plan, language }),
                        'billing.checkoutFailed',
                      );
                    }}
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
              </Card>
            ))}
          </div>
          {billing.trialAvailable && (
            <p className="text-sm text-ink-muted">{t('billing.cardOnStripe')}</p>
          )}
        </section>
      )}

      {hasSubscription && canManage && (
        <section className="flex flex-col gap-2">
          <div className={`${ACTION} sm:self-start`}>
            {/* The shared Button, with room for its words on two lines (a phone, in Spanish). */}
            <button
              type="button"
              disabled={busy}
              onClick={() => void go(() => staffApi.billingPortal(), 'billing.portalFailed')}
              className="btn btn-secondary w-full py-2 text-base"
            >
              {t('billing.manage')}
            </button>
          </div>
          <p className="text-sm text-ink-muted">{t('billing.manageHint')}</p>
        </section>
      )}
      {canCancel && (
        // Under the manage button and its note (which says "the button above"):
        // first the reason step, then Stripe's cancel page (decision 0038).
        <Link
          href="/billing/cancel"
          className="btn btn-quiet self-center px-2 sm:-ms-2 sm:self-start"
        >
          {t('billing.cancel')}
        </Link>
      )}
      {canKeep && (
        // Where "Cancel plan" would be: take the cancellation off in Stripe,
        // without its portal (decision 0041).
        <div className={`${ACTION} sm:self-start`}>
          <Button disabled={busy} onClick={() => void keep()}>
            {t('billing.keep')}
          </Button>
        </div>
      )}
    </div>
  );
}
