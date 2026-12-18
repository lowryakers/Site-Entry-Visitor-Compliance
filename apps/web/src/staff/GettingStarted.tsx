// What a new site needs to go live, on the first screen after sign-up: no
// menus to find. Shown to owners and admins until the first visitor signs in.
import type { BillingState, EntryPointInfo, Plan, UploadMode } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'wouter';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Notice } from '../ui/ui.tsx';
import {
  arrivedBackFromCheckout,
  rememberCheckoutFromStart,
  returnedFromCheckoutThisLoad,
} from './checkout-from-start.ts';
import { useRechecks } from './rechecks.ts';
import { LogoControl, useBranding } from './setup/BrandingSection.tsx';
import { SetupHelpOffer } from './SetupHelp.tsx';

function Step({
  n,
  total,
  done,
  children,
}: {
  n: number;
  total: number;
  done: boolean;
  children: ReactNode;
}) {
  const { t } = useStaffI18n();
  return (
    <li className="flex gap-3">
      <span
        className={`flex size-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${
          done ? 'bg-accent text-accent-ink' : 'border-2 border-accent text-accent'
        }`}
      >
        <span aria-hidden>{done ? '✓' : n}</span>
        <span className="sr-only">
          {t('start.stepOf', { n, total })}
          {done ? `, ${t('start.done')}` : ''}
        </span>
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-2">{children}</div>
    </li>
  );
}

const noRefresh = () => Promise.resolve();

// Only the next step's action is filled; the rest are outlined (one primary at a time).
const actionClass = (primary: boolean) =>
  `flex min-h-(--spacing-touch) items-center justify-center self-start rounded-(--radius-control) px-5 font-semibold ${
    primary
      ? 'bg-accent text-accent-ink hover:bg-accent-strong active:shadow-[inset_0_0_0_100vmax_rgb(0_0_0/0.22)]'
      : 'border border-line bg-paper text-ink hover:bg-surface active:bg-line'
  }`;

export function GettingStarted({
  billing,
  organizationName,
  isOwner,
  billingFailed = false,
  onRefreshBilling,
  onLoaded,
  uploads = 'inline',
}: {
  billing: BillingState | null;
  /** Billing could not load: count it as in, so the page is not waited on forever. */
  billingFailed?: boolean;
  organizationName: string;
  /** Only an owner can start the trial (decision 0022). */
  isOwner: boolean;
  /** Reads billing again: back from Checkout, until the trial shows. */
  onRefreshBilling?: (() => Promise<unknown>) | undefined;
  /** Called once everything the panel shows has loaded, so the page knows its height. */
  onLoaded?: () => void;
  /** How a file is sent: to the bucket, or inside the request (decision 0058). */
  uploads?: UploadMode;
}) {
  const { t, language } = useStaffI18n();
  const [point, setPoint] = useState<EntryPointInfo | null>(null);
  const [pointIn, setPointIn] = useState(false);
  const [branding, setBranding] = useBranding();

  useEffect(() => {
    staffApi.entryPoints().then(
      (points) => {
        setPoint(points.find((p) => p.url) ?? null);
        setPointIn(true);
      },
      () => {
        setPoint(null);
        setPointIn(true);
      },
    );
  }, []);
  const loaded = pointIn && branding !== null && (billing !== null || billingFailed);
  useEffect(() => {
    if (loaded) onLoaded?.();
  }, [loaded, onLoaded]);

  // Back from Stripe's Checkout (decision 0056): Stripe sends the owner back
  // only once the subscription is made, so the trial step is done and the
  // poster is next, even while Stripe's webhook is still on its way. Read once,
  // then forgotten, so a reload shows only what billing says.
  const [backFromCheckout] = useState(
    () => arrivedBackFromCheckout() || returnedFromCheckoutThisLoad(),
  );
  useEffect(() => {
    if (backFromCheckout) window.history.replaceState(null, '');
  }, [backFromCheckout]);
  const [checkoutBusy, setCheckoutBusy] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  // Straight to Stripe's Checkout, without the Billing screen in between (decision 0056).
  const checkout = async (plan: Plan) => {
    setCheckoutBusy(true);
    setCheckoutError(null);
    try {
      const { url } = await staffApi.checkout({ plan, language });
      rememberCheckoutFromStart(point?.id ?? null);
      window.location.assign(url);
    } catch {
      setCheckoutError(t('billing.checkoutFailed', { email: COMPANY.email }));
      setCheckoutBusy(false);
    }
  };

  // In the order that works: the QR code only works once the trial has
  // started, so the trial comes first, then the poster, then a test.
  const billingOn = billing?.enabled === true;
  useRechecks(
    backFromCheckout && billingOn && onRefreshBilling !== undefined,
    billing?.qrActive === true,
    onRefreshBilling ?? noRefresh,
  );
  const trialDone = !billingOn || billing.qrActive || backFromCheckout;
  // Only a site's first subscription has a trial: a lapsed site chooses a plan.
  const lapsed = billingOn && !billing.trialAvailable;
  type Item = { key: string; done: boolean; render: (primary: boolean) => ReactNode };
  const items: Item[] = [
    ...(billingOn
      ? [
          {
            key: 'trial',
            done: trialDone,
            render: (primary: boolean) => (
              <>
                <p>{lapsed ? t('billing.lapsed') : t('start.trial', { days: TRIAL_DAYS })}</p>
                {!billing.qrActive && backFromCheckout && (
                  <p role="status" className="text-sm text-ink-muted">
                    {t('billing.started')}
                  </p>
                )}
                {!trialDone &&
                  (!isOwner ? (
                    <Notice tone="setup">{t(lapsed ? 'billing.askOwner' : 'qr.askOwner')}</Notice>
                  ) : lapsed ? (
                    <Link href="/billing" className={actionClass(primary)}>
                      {t('billing.lapsedAction')}
                    </Link>
                  ) : (
                    <>
                      <p className="text-sm text-ink-muted">
                        {t('start.trialThen', { price: PRICES.monthly })}
                      </p>
                      <button
                        type="button"
                        disabled={checkoutBusy}
                        onClick={() => void checkout('monthly')}
                        className={`${actionClass(primary)} disabled:opacity-60`}
                      >
                        {t('start.trialAction')}
                      </button>
                      <button
                        type="button"
                        disabled={checkoutBusy}
                        onClick={() => void checkout('yearly')}
                        className="flex min-h-(--spacing-touch) items-center self-start text-left font-medium text-accent underline underline-offset-4 hover:text-accent-strong disabled:opacity-60"
                      >
                        {t('start.trialYearly', { price: PRICES.yearly })}
                      </button>
                      {checkoutError && <Notice tone="warning">{checkoutError}</Notice>}
                    </>
                  ))}
              </>
            ),
          },
        ]
      : []),
    ...(point
      ? [
          {
            key: 'poster',
            done: false,
            render: (primary: boolean) => (
              <>
                <p>{t('start.poster')}</p>
                <Link href={`/qr/${point.id}/poster`} className={actionClass(primary)}>
                  {t('start.posterAction')}
                </Link>
              </>
            ),
          },
        ]
      : []),
    { key: 'test', done: false, render: () => <p>{t('start.test')}</p> },
  ];
  const next = items.findIndex((item) => !item.done);

  return (
    <section
      aria-labelledby="start-title"
      className="flex flex-col gap-4 rounded-(--radius-card) border border-accent/40 bg-paper p-4 shadow-xs sm:p-6 print:hidden"
    >
      <div>
        <h2 id="start-title" className="text-2xl">
          {t('start.title')}
        </h2>
        <p className="text-ink-muted">{t('start.intro')}</p>
      </div>
      <ol className="flex flex-col gap-5">
        {items.map((item, i) => (
          <Step key={item.key} n={i + 1} total={items.length} done={item.done}>
            {item.render(i === next)}
          </Step>
        ))}
      </ol>
      {/* Beside the steps, not one of them: the sign-in as visitors see it,
          before the trial makes the QR code live (decision 0057). */}
      {point && (
        <div className="border-t border-accent/20 pt-4">
          <p className="pb-2 text-sm text-ink-muted">{t('preview.intro')}</p>
          <Link href={`/preview/${point.id}`} className={actionClass(false)}>
            {t('preview.link')}
          </Link>
        </div>
      )}
      <div className="border-t border-accent/20 pt-4">
        <p className="pb-2 text-sm text-ink-muted">{t('start.logo')}</p>
        <LogoControl
          branding={branding}
          onChange={setBranding}
          organizationName={organizationName}
          compact
        />
      </div>
      {/* Optional, beside the steps and not one of them (decision 0031): the
          ten-minute setup never opens it. */}
      <div className="border-t border-accent/20 pt-4">
        <p className="pb-2 text-sm text-ink-muted">{t('start.procedure')}</p>
        <Link href="/setup/procedure" className={actionClass(false)}>
          {t('start.procedureAction')}
        </Link>
      </div>
      {/* Below the steps, not one of them (decision 0074): the ten-minute
          setup never opens it. */}
      <SetupHelpOffer uploads={uploads} />
    </section>
  );
}
