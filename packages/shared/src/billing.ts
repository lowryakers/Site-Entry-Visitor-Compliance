// Billing contracts. One published price per location; everything included.
import { z } from 'zod';

import { Language } from './content.ts';
import { PLANS } from './plans.ts';
import { NOTE_MAX, RETENTION_REASONS } from './retention.ts';

export { PLANS, PRICES, TRIAL_DAYS } from './plans.ts';
export const Plan = z.enum(PLANS);
export type Plan = z.infer<typeof Plan>;

export const SubscriptionStatus = z.enum([
  'incomplete',
  'incomplete_expired',
  'trialing',
  'active',
  'past_due',
  'canceled',
  'unpaid',
  'paused',
]);
export type SubscriptionStatus = z.infer<typeof SubscriptionStatus>;

const instant = z.iso.datetime({ offset: true });

/**
 * A discount on the site's subscription: a Stripe promotion code or coupon
 * (decision 0104), as Stripe reports it. Exactly one of percentOff and
 * amountOffCents is set. endsAt is set for a repeating coupon; a forever one
 * lasts as long as the plan runs and a once one applies to one charge.
 */
export const Discount = z.object({
  name: z.string().nullable(),
  percentOff: z.number().positive().max(100).nullable(),
  amountOffCents: z.number().int().positive().nullable(),
  duration: z.enum(['forever', 'once', 'repeating']),
  endsAt: instant.nullable(),
});
export type Discount = z.infer<typeof Discount>;

export const BillingState = z.object({
  /** False where billing is switched off (development, staging): QR codes are always live. */
  enabled: z.boolean(),
  status: SubscriptionStatus.nullable(),
  plan: Plan.nullable(),
  /**
   * What the site's subscription is charged per location, in cents, as Stripe
   * last reported it. A site that subscribed at an earlier price keeps it
   * (decision 0067). Null when there is no subscription or Stripe gave none.
   */
  priceCents: z.number().int().positive().nullable(),
  trialEnd: instant.nullable(),
  currentPeriodEnd: instant.nullable(),
  /** Set to end rather than renew (a cancellation is scheduled, decision 0037). */
  cancelAtPeriodEnd: z.boolean(),
  /** When a scheduled cancellation takes effect, if Stripe gave a date. */
  cancelAt: instant.nullable(),
  /** The discount Stripe applies to the plan, while it lasts (decision 0104). Read only. */
  discount: Discount.nullable(),
  /** Whether visitors can sign in through this site's QR codes right now. */
  qrActive: z.boolean(),
  /** Whether starting checkout includes the free trial (only a site's first subscription does). */
  trialAvailable: z.boolean(),
  /** After the subscription ends: when the site's data will be deleted. Export before then. */
  deletesOn: instant.nullable(),
});
export type BillingState = z.infer<typeof BillingState>;

/** Starting checkout: the plan, and the app's language for Stripe's page (decision 0042). */
export const CheckoutRequest = z.strictObject({ plan: Plan, language: Language.default('en') });
export type CheckoutRequest = z.input<typeof CheckoutRequest>;

/**
 * "Cancel plan": the owner's reason, and their words for some reasons (decision
 * 0038). The reason is optional: "Skip and cancel" sends none (decision 0069).
 */
export const CancelRequest = z.strictObject({
  reason: z.enum(RETENTION_REASONS).optional(),
  note: z.string().trim().max(NOTE_MAX).optional(),
});
export type CancelRequest = z.input<typeof CancelRequest>;

export const RedirectTo = z.object({ url: z.url() });
export type RedirectTo = z.infer<typeof RedirectTo>;

/**
 * The 60-day full refund (decision 0080), for the site's owner. Worked out on
 * the server from Stripe: the browser never sends an amount or a date.
 * - none: nothing to offer (no paid charge, the 60 days have passed, or the
 *   refund has been given).
 * - eligible: everything paid can be refunded until `refundBy` (60 days after
 *   the first paid charge, in UTC). `timeZone` is the site's, for showing it.
 *   `recordsUntil`: how long records stay downloadable if refunded now.
 */
export const GuaranteeState = z.discriminatedUnion('state', [
  z.object({ state: z.literal('none') }),
  z.object({
    state: z.literal('eligible'),
    refundBy: instant,
    amountCents: z.int().positive(),
    recordsUntil: instant,
    timeZone: z.string(),
  }),
]);
export type GuaranteeState = z.infer<typeof GuaranteeState>;

/** Asking for it: the language the owner's email is written in. Nothing else. */
export const GuaranteeRefundRequest = z.strictObject({ language: Language.default('en') });
export type GuaranteeRefundRequest = z.input<typeof GuaranteeRefundRequest>;

/** Done: what was refunded in total, when, and how long records stay downloadable. */
export const GuaranteeRefunded = z.object({
  amountCents: z.int().nonnegative(),
  refundedAt: instant,
  recordsUntil: instant,
  timeZone: z.string(),
});
export type GuaranteeRefunded = z.infer<typeof GuaranteeRefunded>;
