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
  'video.saveFailed': 'No se guardó que vio el video. Revise su conexión e inténtelo de nuevo.',
  'video.later': 'Verlo en la entrada',
  'video.beforeArrival': 'Este sitio le pide verlo antes de llegar.',
  'video.first.title': 'Primero vea el video de seguridad',
  'video.first.body':
    'Este sitio pide a los visitantes ver su video de seguridad en su propio teléfono antes de registrarse. Si le invitaron, abra en este teléfono el enlace de la invitación que recibió por correo, vea el video allí y vuelva a escanear el código.',
  'video.first.noInvite': '¿No tiene invitación? Pida a la persona que visita que le envíe una.',
};
