// The rules of a referral (decision 0097) that need no database and no Stripe:
// the code, the amount, and the address comparisons of the self-referral checks.
import { randomInt } from 'node:crypto';
import type { Plan } from '@app/shared';
import { REFERRAL_CODE_ALPHABET, REFERRAL_CODE_LENGTH } from '@app/shared/referrals';

/** A new random code: 8 characters, no look-alikes. Unique is the table's job. */
export function newReferralCode(): string {
  let code = '';
  for (let i = 0; i < REFERRAL_CODE_LENGTH; i++)
    code += REFERRAL_CODE_ALPHABET.charAt(randomInt(REFERRAL_CODE_ALPHABET.length));
  return code;
}

/**
 * One free month for one location, at the price this account actually pays
 * (Lowry, 2026-12-16): the monthly unit amount (an earlier price stays,
 * decision 0067), or the yearly one divided by 12, to the nearest cent. Never
 * multiplied by the number of locations. Null when there is no price to go by.
 */
export function freeMonthCents(plan: Plan | null, unitAmountCents: number | null): number | null {
  if (unitAmountCents === null || unitAmountCents <= 0) return null;
  if (plan === 'monthly') return unitAmountCents;
  if (plan === 'yearly') return Math.round(unitAmountCents / 12);
  return null;
}

/**
 * Free email providers: many unrelated businesses share these, so the same
 * one on both sides is not a sign of self-referral. The one list, used by
 * the domain check below.
 */
export const FREE_EMAIL_DOMAINS: ReadonlySet<string> = new Set([
  'gmail.com',
  'googlemail.com',
  'yahoo.com',
  'ymail.com',
  'rocketmail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'gmx.com',
  'gmx.us',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'fastmail.com',
  'hey.com',
  'att.net',
  'comcast.net',
  'verizon.net',
  'sbcglobal.net',
  'bellsouth.net',
  'cox.net',
  'charter.net',
  'earthlink.net',
]);

const GMAIL: ReadonlySet<string> = new Set(['gmail.com', 'googlemail.com']);

/** The part after @, lower case. */
export const domainOf = (email: string) => email.trim().toLowerCase().split('@').pop() ?? '';

/**
 * One mailbox, however it is written: lower case, without a +tag, and for
 * Gmail without dots (Gmail ignores them), with googlemail.com as gmail.com.
 */
export function mailbox(email: string): string {
  const address = email.trim().toLowerCase();
  const at = address.lastIndexOf('@');
  if (at < 0) return address;
  let local = address.slice(0, at).split('+')[0] ?? '';
  let domain = address.slice(at + 1);
  if (GMAIL.has(domain)) {
    local = local.replaceAll('.', '');
    domain = 'gmail.com';
  }
  return `${local}@${domain}`;
}

/** Whether any address on one side is the same mailbox as one on the other. */
export function shareAnAddress(a: readonly string[], b: readonly string[]): boolean {
  const theirs = new Set(b.map(mailbox));
  return a.some((e) => theirs.has(mailbox(e)));
}

/** Whether both sides use one company email domain (a free provider's never counts). */
export function shareACompanyDomain(a: readonly string[], b: readonly string[]): boolean {
  const company = (list: readonly string[]) =>
    new Set(list.map(domainOf).filter((d) => d !== '' && !FREE_EMAIL_DOMAINS.has(d)));
  const theirs = company(b);
  return [...company(a)].some((d) => theirs.has(d));
}

/** When a refused credit is tried again: 5 minutes, doubling, at most a day apart. */
export const RETRY_LIMIT = 12;
export function retryDelayMs(attempts: number): number {
  return Math.min(5 * 60_000 * 2 ** Math.max(0, attempts - 1), 24 * 60 * 60_000);
}
