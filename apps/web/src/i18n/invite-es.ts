// es: needs a native read (every string in this file is new, decision 0088).
import type { InviteMessageKey } from './invite-en.ts';

export const inviteEs: Record<InviteMessageKey, string> = {
  'invite.notFound':
    'Este enlace de invitación no es válido. Pida uno nuevo a la persona que le invitó.',
  'invite.ended.title': 'Esta invitación terminó',
  'invite.ended.body': 'Regístrese en el sitio como siempre: escanee el código QR de la entrada.',
  'invite.arrived.title': 'Esta invitación ya se usó',
  'invite.arrived.body': 'Para registrarse de nuevo, escanee el código QR de la entrada.',
  'invite.canceled.title': 'Esta invitación fue cancelada',
  'invite.canceled.body':
    'Pregunte a la persona que le invitó, o regístrese en el sitio como siempre: escanee el código QR de la entrada.',
  'invite.intro.title': 'Prepare su visita',
  'invite.intro.day': 'Su visita: {day}',
  'invite.intro.host': 'Visita a: {host}',
  'invite.intro.body':
    'Dé sus datos, firme los acuerdos del sitio y agregue los documentos que se pidan. Las preguntas de salud las contesta en el sitio, no aquí.',
  'invite.intro.start': 'Empezar',
  'invite.details.title': 'Sus datos',
  'invite.details.email': 'Correo electrónico',
  'invite.details.emailNote': 'El correo al que se envió su invitación.',
  'invite.save': 'Guardar y terminar',
  'invite.saving': 'Guardando…',
  'invite.failed': 'No se guardó. Revise su conexión e inténtelo de nuevo.',
  'invite.storage': 'No pudimos guardar su documento. Inténtelo de nuevo.',
  'invite.done.title': 'Está listo para su visita',
  'invite.done.body':
    'Al llegar, escanee el código QR de la entrada con este teléfono. Conteste allí las preguntas de salud y recibirá su pase.',
  'invite.done.otherPhone':
    '¿Va a traer otro teléfono? Abra el enlace de su correo en ese teléfono antes de llegar.',
  'invite.done.change': 'Cambiar mis datos',
  // es: needs a native read
  'invite.video.watch': 'Ver el video de seguridad',
  // es: needs a native read
  'invite.video.watched': 'Usted ya vio el video de seguridad del sitio.',
  // es: needs a native read
  'invite.video.atGate': 'El sitio tiene un video de seguridad. Véalo ahora o en la entrada.',
  // es: needs a native read
  'invite.video.required': 'El sitio le pide ver su video de seguridad antes de llegar.',
  'invite.welcome.title': 'Hola, {name}',
  'invite.welcome.ready':
    'Le esperan. Usted firmó los acuerdos del sitio antes de llegar: conteste las preguntas de abajo para registrarse.',
};
