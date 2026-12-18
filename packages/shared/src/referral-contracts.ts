// Contracts for Setup, Refer a plant, and the sign-up page's referral check
// (decision 0098). The referrer sees counts and a status per site it referred,
// never a referred site's name, email or account.
import { z } from 'zod';

/** One site referred, as the referrer sees it. */
export const ReferredSiteStatus = z.enum([
  'signed_up',
  'in_trial',
  'credit_added',
  /** Became a paying customer; no free month for the referrer (yearly limit reached). */
  'paying_no_credit',
  'not_eligible',
  /** Took the 60-day refund: unused credit was taken back. */
  'refunded',
]);
export type ReferredSiteStatus = z.infer<typeof ReferredSiteStatus>;

export const ReferralSection = z.object({
  code: z.string(),
  /** https://<app origin>/signup?ref=<CODE> */
  link: z.url(),
  /** Sites that signed up through the link. */
  referred: z.number().int().nonnegative(),
  /** Of those, how many became paying customers. */
  paying: z.number().int().nonnegative(),
  /** Free months earned this calendar year (UTC), out of cap. */
  monthsThisYear: z.number().int().nonnegative(),
  cap: z.number().int().positive(),
  /** Newest first. */
  sites: z.array(z.object({ signedUpAt: z.iso.datetime(), status: ReferredSiteStatus })),
});
export type ReferralSection = z.infer<typeof ReferralSection>;

/** Whether a code from ?ref= belongs to a site. Nothing else about it. */
export const ReferralCheck = z.object({ valid: z.boolean() });
export type ReferralCheck = z.infer<typeof ReferralCheck>;
