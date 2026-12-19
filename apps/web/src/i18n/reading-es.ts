// es: needs a native read (every string in this file is new, decision 0109).
import type { ReadingMessageKey } from './reading-en.ts';

export const readingEs: Record<ReadingMessageKey, string> = {
  'reading.reading': 'Leyendo el certificado…',
  'reading.title': 'Leído del certificado, por favor revíselo',
  'reading.intro':
    'Cambie lo que esté mal. Lo que no se pudo leer queda en blanco: complételo si puede.',
  'reading.expiresRead': 'Completado a partir del certificado, por favor revíselo',
  'reading.unclear': 'No se pudo leer, por favor revíselo',
  'reading.insured': 'Asegurado (titular de la póliza)',
  'reading.insurer': 'Compañía de seguros',
  'reading.coverage': 'Cobertura {n}',
  'reading.type': 'Tipo de cobertura',
  'reading.policyNumber': 'Número de póliza',
  'reading.effectiveOn': 'Comienza',
  'reading.expiresOn': 'Vence',
  'reading.file': 'El certificado',
  'reading.fileAlt': 'El certificado que eligió',
  'reading.pdf': 'Archivo PDF',
  'reading.openFile': 'Abrir el archivo',
};
