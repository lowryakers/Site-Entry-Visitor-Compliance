import type { AuditorMessageKey } from './auditor-en.ts';

// es: needs a native read (the auditor's page, decision 0082)
export const auditorEs: Record<AuditorMessageKey, string> = {
  'auditor.title': 'Registros compartidos con usted',
  'auditor.intro':
    '{site} compartió sus registros de visitantes del {from} al {to}. Aquí puede leerlos, buscarlos y comprobarlos. No se puede cambiar nada.',
  'auditor.until': 'Este enlace funciona hasta el {date}.',
  'auditor.packet': 'Descargar el paquete de auditoría (PDF)',
  'auditor.packetNote':
    'Todas las visitas en estas fechas, con firmas, documentos y el texto exacto firmado.',
  'auditor.seal.title': 'Sello de los registros',
  'auditor.seal.newest': 'Sello más reciente, del {day}:',
  'auditor.seal.none':
    'Aún no hay sello. El primero se calcula la noche después del primer día del sitio.',
  // es: needs a native read (the last sentence, decision 0085)
  'auditor.seal.note':
    'Cada noche se calcula una huella SHA-256 de las firmas, los textos de los acuerdos, los documentos, las hojas en papel agregadas y el registro de auditoría del día, encadenada a la del día anterior. Un registro cambiado después ya no coincidiría con su sello: los registros muestran cualquier alteración. Salvo que lo desactiven, los dueños del sitio reciben cada lunes por correo los sellos de la semana: una copia que queda fuera de Entrisa.',
  'auditor.check.title': 'Comprobar este registro',
  'auditor.check.intro':
    'Vuelve a calcular cada huella a partir de los registros tal como están ahora, y las compara.',
  'auditor.check.button': 'Comprobar este registro',
  'auditor.check.running': 'Comprobando…',
  'auditor.check.wordingsOk':
    'Cada texto firmado en estas fechas coincide con su huella ({n} textos).',
  'auditor.check.wordingBad': '{title}, revisión {revision}: no coincide con su huella.',
  'auditor.check.noWordings': 'No se firmó ningún acuerdo en estas fechas.',
  'auditor.check.sealsOk': 'Se recalcularon {n} días sellados: cada uno coincide con su sello.',
  'auditor.check.sealsBroken':
    'Hubo registros cambiados después de sellarse: {n} días desde el {day} ya no coinciden con sus sellos.',
  'auditor.check.noSeals': 'Ningún día de estas fechas tiene sello todavía.',
  'auditor.check.unsealed': '{n} días de estas fechas aún no tienen sello.',
  'auditor.check.pastPeriod':
    '{n} días sellados son anteriores al período en que el sitio guarda registros, así que solo se comprobó su cadena.',
  'auditor.check.failed': 'La comprobación no terminó. Inténtelo de nuevo.',
  'auditor.visits.title': 'Visitas',
  'auditor.search': 'Buscar por nombre o empresa',
  'auditor.visits.none': 'Ninguna visita coincide.',
  'auditor.visits.more': 'Se muestran las {n} más recientes. Busque para encontrar otras.',
  'auditor.visit.out': 'Salida registrada el {at}',
  'auditor.visit.stillIn': 'Sin salida registrada',
  'auditor.visit.signatures': 'Firmas: {n}',
  'auditor.ended': 'Este enlace ya no funciona',
  'auditor.endedNote':
    'Se detuvo, se le acabó el tiempo o se copió mal. Pida un enlace nuevo al sitio.',
  'auditor.loadFailed': 'Los registros no cargaron. Revise su conexión e inténtelo de nuevo.',
  'auditor.retry': 'Intentar de nuevo',
};
