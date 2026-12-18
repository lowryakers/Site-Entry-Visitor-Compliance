// The 60-day full refund (decision 0080): one screen to confirm, then what was
// done. The amount and the dates come from the server, which works them out
// from Stripe; the browser sends only the language for the owner's email.
import type { GuaranteeRefunded, GuaranteeState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { useEffect, useRef, useState } from 'react';
import { Link, Redirect } from 'wouter';
import { ApiError } from '../api.ts';
import { staffApi } from '../staff-api.ts';
import { useStaffI18n } from '../i18n/staff.tsx';
import { Button, Notice } from '../ui/ui.tsx';
import { dollars, siteDay } from './format.ts';

const SECONDARY =
  'flex min-h-(--spacing-touch) items-center justify-center rounded-(--radius-control) border border-field bg-paper px-5 text-base font-semibold text-ink hover:bg-surface active:bg-line';

export function RefundPage({ onRefresh }: { onRefresh: () => Promise<unknown> }) {
  const { t, language } = useStaffI18n();
  const heading = useRef<HTMLHeadingElement>(null);
  const [offer, setOffer] = useState<GuaranteeState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [done, setDone] = useState<GuaranteeRefunded | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    staffApi.billingGuarantee().then(setOffer, () => {
      setLoadFailed(true);
    });
  }, []);
  // Focus lands on the heading, so a screen reader starts at the question, then at the result.
  useEffect(() => {
    heading.current?.focus();
  }, [offer, done]);

  const refund = async () => {
    setBusy(true);
    setError(null);
    try {
      setDone(await staffApi.billingRefund({ language }));
      void onRefresh();
    } catch (err) {
      setError(
        t(err instanceof ApiError && err.status === 400 ? 'refund.closed' : 'refund.failed', {
          email: COMPANY.email,
        }),
      );
    } finally {
      setBusy(false);
    }
  };

  const title = 'text-[1.75rem] leading-tight text-ink outline-none sm:text-[2rem]';
  if (done)
    return (
      <section className="flex max-w-xl flex-col gap-4">
        <h1 ref={heading} tabIndex={-1} className={title}>
          {t('refund.done', { amount: dollars(done.amountCents) })}
        </h1>
        <p>{t('refund.doneStatement')}</p>
        <p className="text-ink-muted">
          {t('refund.doneRecords', {
            date: siteDay(language, done.recordsUntil, done.timeZone),
          })}
        </p>
        <Link href="/billing" className={`${SECONDARY} self-start`}>
          {t('refund.back')}
        </Link>
      </section>
    );
  if (loadFailed)
    return <Notice tone="warning">{t('refund.failed', { email: COMPANY.email })}</Notice>;
  if (!offer) return <p>{t('common.loading')}</p>;
  // Nothing to offer (past day 60, or already refunded): back to Billing.
  if (offer.state !== 'eligible') return <Redirect to="/billing" replace />;

  return (
    <section className="flex max-w-xl flex-col gap-4">
      <h1 ref={heading} tabIndex={-1} className={title}>
        {t('refund.question', { amount: dollars(offer.amountCents) })}
      </h1>
      <p>{t('refund.records', { date: siteDay(language, offer.recordsUntil, offer.timeZone) })}</p>
      {error && <Notice tone="warning">{error}</Notice>}
      {/* Refunding and keeping the plan carry the same weight. */}
      <div className="grid gap-3 sm:grid-cols-2">
        <Button disabled={busy} onClick={() => void refund()}>
          {t('refund.confirm')}
        </Button>
        <Link href="/billing" className={SECONDARY}>
          {t('cancel.keep')}
        </Link>
      </div>
    </section>
  );
}
