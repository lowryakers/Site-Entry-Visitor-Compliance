// The site's subscription: start the free trial (card in Stripe's own checkout),
// see where it stands, and manage card, plan or cancellation in Stripe's portal.
import type { BillingState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { useState } from 'react';
import { api } from '../api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { formatDateTime } from './format.ts';
import { Badge, PageTitle } from './parts.tsx';

const CARD =
  'flex flex-col gap-3 rounded-(--radius-card) border border-line bg-paper p-4 shadow-xs sm:p-6';

export function BillingPage({ billing, canManage }: { billing: BillingState; canManage: boolean }) {
  const { t, language } = useStaffI18n();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const justStarted = new URLSearchParams(window.location.search).has('started');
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

  return (
    <>
      <PageTitle title={t('billing.title')} />
      {justStarted && needsPlan && <Notice>{t('billing.started')}</Notice>}
      {error && <Notice tone="warning">{error}</Notice>}

      {hasSubscription && billing.status && (
        <section className={`${CARD} gap-1`}>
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
          {billing.status === 'trialing' &&
            billing.trialEnd &&
            billing.plan &&
            !billing.cancelAtPeriodEnd && (
              <p className="text-sm text-ink-muted">
                {t('billing.firstCharge', {
                  price: PRICES[billing.plan],
                  date: date(billing.trialEnd),
                })}
              </p>
            )}
          {billing.currentPeriodEnd && billing.status !== 'trialing' && (
            <p className="text-sm text-ink-muted">
              {t(billing.cancelAtPeriodEnd ? 'billing.ends' : 'billing.renews', {
                date: date(billing.currentPeriodEnd),
              })}
            </p>
          )}
        </section>
      )}

      {needsPlan &&
        (canManage ? (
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
                  <p className="text-lg font-semibold">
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
                        void go(() => api.checkout({ plan }), 'billing.checkoutFailed')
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
        ) : (
          <Notice>{t('billing.ownerOnly')}</Notice>
        ))}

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
    </>
  );
}
