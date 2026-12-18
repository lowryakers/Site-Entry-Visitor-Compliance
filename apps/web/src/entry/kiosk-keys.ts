// Where a kiosk tablet keeps what it needs with no signal (decision 0090), by
// entry token. In the first download because the page must know, before the
// form loads, whether this tablet has a form kept to fall back on; the rest
// is in kiosk-offline.tsx, fetched only on a kiosk.
//
// - entrisa:kiosk:config:<token> the last sign-in form this tablet loaded (no visitor's data);
// - entrisa:kiosk:queue:<token>  sign-ins finished with no signal, oldest first, until sent.
//   Never a screening answer: only "passed" or "stopped" (decision 0021).
// Document files wait in IndexedDB (kiosk-files.ts), named by the sign-in's id.
export const KIOSK_CONFIG = 'entrisa:kiosk:config:';
export const KIOSK_QUEUE = 'entrisa:kiosk:queue:';

/** Whether this tablet kept a kiosk form for this link. */
export function kioskKept(token: string): boolean {
  try {
    return localStorage.getItem(KIOSK_CONFIG + token) !== null;
  } catch {
    return false;
  }
}
