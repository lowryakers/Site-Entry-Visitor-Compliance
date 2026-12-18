// A site's locations, and adding one after sign-up (decision 0095). The plan is
// charged per location, so adding one raises the subscription's quantity.
import { z } from 'zod';

import { Discount, Plan } from './billing.ts';

const instant = z.iso.datetime({ offset: true });

export const LocationInfo = z.object({
  id: z.uuid(),
  name: z.string(),
  /** IANA zone name. */
  timezone: z.string(),
  createdAt: instant,
  /** The location's QR poster ("Main entrance"), for its poster link; null if it has none. */
  posterEntryPointId: z.uuid().nullable(),
});
export type LocationInfo = z.infer<typeof LocationInfo>;
/** Oldest first: the first is the location made at sign-up. */
export const LocationInfos = z.array(LocationInfo);

/**
 * What adding one more location does to the plan, before anything is added.
 * Every amount comes from Stripe: the unit price on the subscription (an
 * earlier price stays, decision 0067) and its invoice preview for the rest of
 * the period. 'none': no live subscription (never started, ended, or billing
 * off), so nothing is charged now and Checkout later counts every location.
 */
export const LocationPreview = z.object({
  currentCount: z.number().int().nonnegative(),
  newCount: z.number().int().positive(),
  billing: z.enum(['none', 'billed']),
  plan: Plan.nullable(),
  /** Per location, in cents. */
  unitAmountCents: z.number().int().nonnegative().nullable(),
  /** Per month or per year (the plan's), in cents, with the new location. */
  newTotalCents: z.number().int().nonnegative().nullable(),
  /** What Stripe adds to the next invoice for the rest of this period (0 in a trial). */
  prorationCents: z.number().int().nullable(),
  /** Set while trialing: the new total starts with the first charge after it. */
  trialEnd: instant.nullable(),
  /** Set when the plan is set to end: the date it ends. Adding does not change that. */
  endsOn: instant.nullable(),
  /**
   * The plan's promotion code or coupon while it lasts (decision 0104), as
   * Billing shows it. The new total above is before it; Stripe's proration is not.
   */
  discount: Discount.nullable(),
});
export type LocationPreview = z.infer<typeof LocationPreview>;

export const AddLocationRequest = z.strictObject({
  /** Made by the browser once per confirmation: a double tap or retry sends the same one. */
  key: z.uuid(),
  name: z.string().trim().min(1).max(200),
  /** IANA zone name; checked by the server. */
  timezone: z.string().trim().min(1).max(64),
});
export type AddLocationRequest = z.input<typeof AddLocationRequest>;

export const LocationAdded = z.object({
  location: LocationInfo,
  locations: LocationInfos,
  /** The plan's new total with this location, in cents; null when nothing is billed. */
  newTotalCents: z.number().int().nonnegative().nullable(),
  plan: Plan.nullable(),
});
export type LocationAdded = z.infer<typeof LocationAdded>;
