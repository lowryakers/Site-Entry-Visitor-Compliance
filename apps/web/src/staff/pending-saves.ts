// Every save the staff app has sent and the server has not yet answered (decision 0086).
// One count for the whole app: Setup's "Saving…" and "Saved"
// lines read it through useSave, and the leave warning (leave-guard.tsx) asks
// it whether leaving now would drop an edit. A save that is not run through
// here is one the warning cannot see, so the Saved lines only exist through
// it (apps/api/test/invariants/save-status.test.ts).
import { useCallback, useState } from 'react';

let inFlight = 0;
const listeners = new Set<() => void>();
const notify = () => {
  listeners.forEach((listener) => {
    listener();
  });
};

/** How many saves are on their way to the server right now. */
export const savesInFlight = () => inFlight;

/** Told each time a save starts or ends. Returns the unsubscribe. */
export function onSavesChange(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Runs one save and counts it until the server answers, whether it succeeds or
 * not. Several at once each count: the warning stays until the last is back.
 */
export async function trackSave<T>(work: () => Promise<T>): Promise<T> {
  inFlight += 1;
  notify();
  try {
    return await work();
  } finally {
    inFlight -= 1;
    notify();
  }
}

declare const tracked: unique symbol;

/**
 * A section's save state, only made by useSave: the one way to show
 * "Saving…" and "Saved" (parts.tsx), so neither can be shown for a save the
 * tracker did not count.
 */
export type SaveState = {
  readonly [tracked]: true;
  /** Sent and not yet answered. */
  readonly saving: boolean;
  /** Answered, and nothing changed or failed since. */
  readonly saved: boolean;
};

/**
 * A section's saves: `run` sends one through the tracker; `state` is what its
 * status line says; `reset` is called on an edit, so "Saved" goes away.
 */
export function useSave() {
  // This section's own saves in flight: several can be queued (a switch
  // flipped twice), and "Saving…" stays until the last is answered.
  const [sending, setSending] = useState(0);
  const [saved, setSaved] = useState(false);
  const run = useCallback(async <T>(work: () => Promise<T>): Promise<T> => {
    setSending((n) => n + 1);
    setSaved(false);
    try {
      const result = await trackSave(work);
      setSaved(true);
      return result;
    } catch (err) {
      setSaved(false);
      throw err;
    } finally {
      setSending((n) => n - 1);
    }
  }, []);
  const reset = useCallback(() => {
    setSaved(false);
  }, []);
  const state = { saving: sending > 0, saved: sending === 0 && saved } as SaveState;
  return { state, run, reset };
}
