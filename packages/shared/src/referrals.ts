// Give a month, get a month (decision 0097): the referral code's format and the
// link built from it. No validation library, so the web app can use these as
// values (the sign-up page reads ?ref=, Setup shows the link).

/** Eight characters from an alphabet without look-alikes: no 0, O, 1, I or L. */
export const REFERRAL_CODE_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
export const REFERRAL_CODE_LENGTH = 8;

/** Free months a referrer can earn in a calendar year (UTC). Lowry, 2026-12-16. */
export const REFERRAL_YEARLY_CAP = 12;

const CODE = new RegExp(`^[${REFERRAL_CODE_ALPHABET}]{${String(REFERRAL_CODE_LENGTH)}}$`);

/**
 * A code as typed or pasted, in the stored form (upper case, no spaces), or
 * null when it cannot be one. Anything else is ignored, never an error.
 */
export function normalizeReferralCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toUpperCase();
  return CODE.test(code) ? code : null;
}

/** https://<app origin>/signup?ref=<CODE> */
export function referralLink(appOrigin: string, code: string): string {
  return `${appOrigin.replace(/\/+$/, '')}/signup?ref=${encodeURIComponent(code)}`;
}
