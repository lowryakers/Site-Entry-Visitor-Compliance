// es: needs a native read (every string in this file is new, decision 0089).
import type { VideoMessageKey } from './video-en.ts';

export const videoEs: Record<VideoMessageKey, string> = {
  'video.title': 'Video de seguridad',
  'video.intro':
    'Vea el video de seguridad del sitio hasta el final. Puede pausarlo, pero no puede adelantarlo.',
  'video.track.en': 'Inglés',
  'video.track.es': 'Español',
  'video.continue': 'Continuar',
  'video.locked': 'Podrá continuar cuando termine el video.',
  'video.done': 'Gracias por verlo. Ya puede continuar.',
  'video.noSkip': 'No se puede adelantar. El video volvió a donde usted iba.',
  'video.loading': 'Cargando el video…',
  'video.failed': 'El video no cargó. Revise su conexión e inténtelo de nuevo.',
  'video.retry': 'Intentar de nuevo',
  // Lowry's exact text (decision 0092, December 15, 2026): no native read needed.
  'video.slow': 'El video está tardando en cargar.',
  'video.frontDesk': 'Si aún no carga, acuda a la recepción.',
  'video.saveFailed': 'No se guardó que vio el video. Revise su conexión e inténtelo de nuevo.',
  'video.later': 'Verlo en la entrada',
  'video.beforeArrival': 'Este sitio le pide verlo antes de llegar.',
  'video.first.title': 'Primero vea el video de seguridad',
  'video.first.body':
    'Este sitio pide a los visitantes ver su video de seguridad en su propio teléfono antes de registrarse. Escanee este código con su teléfono, o abra el enlace, y véalo hasta el final. Luego regístrese aquí.',
  // es: needs a native read
  'video.first.bodyPhone':
    'Este sitio pide a los visitantes ver su video de seguridad antes de registrarse. Véalo hasta el final y luego vuelva aquí para registrarse.',
  // es: needs a native read
  'video.first.watch': 'Ver el video de seguridad',
  'video.first.link': 'O abra este enlace en su teléfono:',
  'video.first.qrLabel': 'Código que abre el video de seguridad en su teléfono',
  'video.first.waiting': 'Esperando a que vea el video en su teléfono…',
  'video.first.watched': 'Visto en su teléfono. Ya puede registrarse.',
  'video.first.ended': 'Este código se venció. Pida uno nuevo.',
  'video.first.newCode': 'Obtener un código nuevo',
  'video.phone.doneTitle': 'Gracias por verlo',
  'video.phone.done':
    'Vuelva a la pantalla de registro en la entrada para terminar de registrarse.',
  'video.phone.endedTitle': 'Este enlace terminó',
  'video.phone.ended': 'Obtenga un código nuevo en la entrada y vea el video otra vez.',
};
