// es: needs a native read (every string in this file is new, decision 0092).
import type { FilesMessageKey } from './files-en.ts';

export const filesEs: Record<FilesMessageKey, string> = {
  'files.insurance.offer': '¿Usar el certificado de seguro de la última vez? Vence el {date}.',
  'files.insurance.kept':
    'Su certificado de seguro se guarda en este teléfono, para que pueda usarlo en otro sitio.',
  'files.howKept':
    'Solo este teléfono lo guarda. Un sitio recibe su propia copia solo cuando usted decide enviarla. Las firmas nunca pasan de un sitio a otro.',
  'files.use': 'Usar este certificado',
  'files.other': 'Elegir otro archivo',
  'files.forget': 'Olvidar mis archivos',
  'files.forgotten': 'Sus archivos ya no se guardan en este teléfono.',
};
