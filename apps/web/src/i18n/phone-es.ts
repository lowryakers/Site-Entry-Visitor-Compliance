// es: needs a native read (every string in this file is new, decision 0093).
import type { PhoneMessageKey } from './phone-en.ts';

export const phoneEs: Record<PhoneMessageKey, string> = {
  'phone.waiting.signIn':
    'Aún no se ha enviado. Su registro se guarda en este teléfono y se enviará cuando tenga señal.',
  'phone.waiting.signOut':
    'Aún no se ha enviado. Su salida se guarda en este teléfono y se enviará cuando tenga señal.',
  'phone.waiting.keep':
    'Hasta entonces, no borre el historial ni los datos de sitios web de este navegador.',
  'phone.notSent.title': 'No enviado',
  'phone.notSent.signIn.expired':
    'Su registro de {time} no se envió. Esperó señal más de {days} días. Avise al personal del sitio.',
  'phone.notSent.signIn.refused':
    'Su registro de {time} no se envió. El sitio no pudo aceptarlo. Avise al personal del sitio.',
  'phone.notSent.signOut.expired':
    'Su salida de {time} no se envió. Esperó señal más de {days} días. Avise al personal del sitio.',
  'phone.notSent.signOut.refused':
    'Su salida de {time} no se envió. El sitio no pudo aceptarla. Avise al personal del sitio.',
  'phone.notSent.signIn.cleared':
    'Su registro no se envió. Se borró de este teléfono antes de poder enviarse, al borrar los datos del navegador. Regístrese de nuevo.',
  'phone.notSent.signOut.cleared':
    'Su salida no se envió. Se borró de este teléfono antes de poder enviarse, al borrar los datos del navegador. Sigue registrado. Registre su salida de nuevo.',
  'phone.notSent.unknown':
    'Este teléfono ya no tiene lo que esperaba para enviarse y, sin señal, no puede comprobar si se envió. Abra esta página de nuevo cuando tenga señal, o avise al personal del sitio.',
  'phone.video.missed':
    'Este sitio pide ver su video de seguridad. Sin señal no se pudo reproducir; pase a recepción antes de entrar.',
  'phone.ok': 'OK',
  'phone.signInAgain': 'Registrarse de nuevo',
};
