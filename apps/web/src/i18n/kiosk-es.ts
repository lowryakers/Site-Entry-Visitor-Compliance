// es: needs a native read (every string in this file is new, decision 0090).
import type { KioskMessageKey } from './kiosk-en.ts';

export const kioskEs: Record<KioskMessageKey, string> = {
  'kiosk.queue.one': '1 registro en esta tableta está esperando señal para enviarse.',
  'kiosk.queue.other': '{n} registros en esta tableta están esperando señal para enviarse.',
  'kiosk.queue.late.one':
    'Personal: 1 registro en esta tableta lleva más de un día sin enviarse. Revise la conexión de la tableta.',
  'kiosk.queue.late.other':
    'Personal: {n} registros en esta tableta llevan más de un día sin enviarse. Revise la conexión de la tableta.',
  'kiosk.saved.body':
    'Ahora no hay señal. Su registro se guarda en esta tableta y se enviará cuando vuelva la señal.',
};
