// Stripe's Checkout always comes back to Billing (its success address is set on
// the server and stays as it is). Checkout started from "Your site is ready"
// should come back to the next step instead: the poster (decision 0073), or
// "Your site is ready" when the site has no QR code to print (decision 0056).
// The tab remembers where it started. Without storage it comes back to
// Billing, as before.
const KEY = 'checkout-from';
const POSTER = 'poster:';

/**
 * The history state the app arrives at the poster (or "Your site is ready")
 * with, by following such a Checkout back and no other way: an address alone cannot set
 * it, so a typed or bookmarked one never shows a trial as started.
 */
export const BACK_FROM_CHECKOUT = { backFromCheckout: true } as const;

// Set when the app follows such a Checkout back, for this page load and no longer: so
// "Your site is ready", opened after the poster, still shows the trial done
// while Stripe's webhook is on its way, rather than "Start free trial" again.
// A reload forgets it, and shows what billing says.
let returnedThisLoad = false;

export function noteReturnFromCheckout(): void {
  returnedThisLoad = true;
}

export function returnedFromCheckoutThisLoad(): boolean {
  return returnedThisLoad;
}

export function arrivedBackFromCheckout(): boolean {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && 'backFromCheckout' in state;
}

/** `posterId`: the QR code whose poster is next, if the site has one. */
export function rememberCheckoutFromStart(posterId: string | null): void {
  try {
    sessionStorage.setItem(KEY, posterId ? `${POSTER}${posterId}` : 'start');
  } catch {
    // Storage blocked: Checkout comes back to Billing.
  }
}

/**
 * Back from a Checkout that "Your site is ready" started: the app path to go
 * on to (the poster, or "Your site is ready"); null for any other arrival.
 * Reads, never clears; see forget.
 */
export function returnFromCheckoutStartedOnStart(): string | null {
  try {
    if (
      !/\/billing\/?$/.test(window.location.pathname) ||
      !new URLSearchParams(window.location.search).has('started')
    )
      return null;
    const from = sessionStorage.getItem(KEY);
    if (from === 'start') return '/';
    if (from?.startsWith(POSTER) && from.length > POSTER.length)
      return `/qr/${encodeURIComponent(from.slice(POSTER.length))}/poster`;
    return null;
  } catch {
    return null;
  }
}

export function forgetCheckoutFrom(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
