// Stripe's Checkout always comes back to Billing (its success address is set on
// the server and stays as it is). Checkout started from "Your site is ready"
// should come back there instead, where the next step is (decision 0056): the
// tab remembers where it started. Without storage it comes back to Billing, as before.
const KEY = 'checkout-from';

/**
 * The history state the app arrives at "Your site is ready" with, only by
 * following such a Checkout back: an address alone cannot set it, so a typed
 * or bookmarked one never shows a trial as started.
 */
export const BACK_FROM_CHECKOUT = { backFromCheckout: true } as const;

export function arrivedBackFromCheckout(): boolean {
  const state: unknown = window.history.state;
  return typeof state === 'object' && state !== null && 'backFromCheckout' in state;
}

export function rememberCheckoutFromStart(): void {
  try {
    sessionStorage.setItem(KEY, 'start');
  } catch {
    // Storage blocked: Checkout comes back to Billing.
  }
}

/** Back from a Checkout that "Your site is ready" started (read only; see forget). */
export function backFromCheckoutStartedOnStart(): boolean {
  try {
    return (
      /\/billing\/?$/.test(window.location.pathname) &&
      new URLSearchParams(window.location.search).has('started') &&
      sessionStorage.getItem(KEY) === 'start'
    );
  } catch {
    return false;
  }
}

export function forgetCheckoutFrom(): void {
  try {
    sessionStorage.removeItem(KEY);
  } catch {
    // Nothing to forget.
  }
}
