// Stripe's webhook can land a moment after the owner comes back from Stripe:
// read billing again a few times until what it shows has caught up.
import { useEffect, useState } from 'react';

/** After a change in Stripe: read billing again this often, this many times. */
const RECHECK_MS = 2000;
const RECHECKS = 5;

/**
 * Stripe's webhook can land a moment after a change: while `active` and not yet
 * `done`, read billing again every RECHECK_MS, up to RECHECKS times. `waiting`
 * while reading; `gaveUp` when the reads ran out first.
 */
export function useRechecks(active: boolean, done: boolean, onRefresh: () => Promise<unknown>) {
  const [rechecks, setRechecks] = useState(0);
  const waiting = active && !done && rechecks < RECHECKS;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(
      () => {
        void onRefresh().finally(() => {
          setRechecks((n) => n + 1);
        });
      },
      rechecks === 0 ? 0 : RECHECK_MS,
    );
    return () => {
      window.clearTimeout(timer);
    };
  }, [waiting, rechecks, onRefresh]);
  return { waiting, gaveUp: active && !done && rechecks >= RECHECKS };
}
