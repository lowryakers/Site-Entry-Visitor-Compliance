// es: needs a native read (every string in this file)
import type { CertificateMessageKey } from './certificate-en.ts';

export const certificateEs: Record<CertificateMessageKey, string> = {
  'certificate.notFound':
    'Este enlace no es válido. Traiga su nuevo certificado de seguro en su próxima visita.',
  'certificate.title': 'Su nuevo certificado de seguro',
  'certificate.hello':
    'Hola {name}. Su certificado de seguro en {site} vence pronto. Suba el nuevo aquí.',
  'certificate.onlyThis': 'Esta página solo recibe el nuevo certificado. No registra su entrada.',
  'certificate.save': 'Subir certificado',
  'certificate.saving': 'Subiendo…',
  'certificate.failed': 'No se pudo subir. Revise su conexión e intente de nuevo.',
  'certificate.refused':
    'No se aceptó. Revise que sea una foto o un PDF del nuevo certificado y que la fecha sea la de vencimiento.',
  'certificate.datePassed':
    'Esa fecha ya pasó. Escriba la fecha de vencimiento del nuevo certificado.',
  'certificate.done.title': 'Gracias, {name}',
  'certificate.done.body': '{site} ya tiene su nuevo certificado. Es válido hasta el {date}.',
  'certificate.done.next':
    'En el teléfono con el que se registró antes, se lo ofrecerán en su próximo registro.',
  'certificate.used.title': 'Este enlace ya se usó',
  'certificate.used.body':
    'Su nuevo certificado ya está registrado. Para cambiarlo, tráigalo en su próxima visita.',
  'certificate.expired.title': 'Este enlace venció',
  'certificate.expired.body': 'Traiga su nuevo certificado en su próxima visita.',
};
