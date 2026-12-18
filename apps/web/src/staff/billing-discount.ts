// The discount line on Billing (decision 0097): a Stripe promotion code or
// coupon, said plainly next to the plan's own price. Only Stripe's figures are
// shown; nothing here works out what the site pays.
import type { BillingState, Discount } from '@app/shared';
import type { StaffTranslate } from '../i18n/staff.tsx';

const number = (language: string, value: number, cents = false) =>
  new Intl.NumberFormat(language === 'es' ? 'es-US' : 'en-US', {
    minimumFractionDigits: cents && !Number.isInteger(value) ? 2 : 0,
    maximumFractionDigits: 2,
  }).format(value);

/** "Pilot code: 100% off until June 17, 2027", "20% off until …", "$10 off for as long as the plan runs". */
export function discountLine(
  t: StaffTranslate,
  language: string,
  discount: Discount,
  date: (iso: string) => string,
): string {
  const off =
    discount.percentOff !== null
      ? t('billing.discount.percent', { percent: number(language, discount.percentOff) })
      : t('billing.discount.amount', {
          amount: number(language, (discount.amountOffCents ?? 0) / 100, true),
        });
  const line = discount.endsAt
    ? t('billing.discount.until', { off, date: date(discount.endsAt) })
    : discount.duration === 'once'
      ? t('billing.discount.once', { off })
      : t('billing.discount.forever', { off });
  return discount.name
    ? t('billing.discount.named', { name: discount.name, discount: line })
    : line;
}

/**
 * How the discount meets the first charge after a trial: 'covered' when it
 * takes 100% off then, 'less' when it takes part, null when it has ended by then.
 */
export function discountAtTrialEnd(billing: BillingState): 'covered' | 'less' | null {
  const d = billing.discount;
  if (!d || !billing.trialEnd) return null;
  if (d.endsAt && Date.parse(d.endsAt) <= Date.parse(billing.trialEnd)) return null;
  return d.percentOff === 100 ? 'covered' : 'less';
}
