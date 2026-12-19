// The words an export is written in. Spanish must have every English key (a
// type error otherwise), the same rule as the web app's catalogs.
import type { Language, LocalizedText, SignedOutMethod } from '@app/shared';
import { localize } from '@app/shared/locale';

const en = {
  title: 'Visitor records',
  range: 'Visits from {from} to {to}',
  generated: 'Generated {at} by {name}',
  'visits.one': '{n} visit',
  'visits.other': '{n} visits',
  'signatures.one': '{n} signature',
  'signatures.other': '{n} signatures',
  howToVerify:
    'Each signature carries the SHA-256 fingerprint of the exact wording signed. The wording is reproduced in full at the end of this document; its fingerprint can be recomputed from the title and text (title, a blank line, then the text).',
  timesIn: 'Times are shown in each site’s local time zone.',
  none: 'No visits in this period.',
  visitorType: 'Visitor type',
  company: 'Company',
  location: 'Location',
  host: 'Visiting',
  contact: 'Contact',
  signedIn: 'Signed in',
  // A sign-in kept with no signal on a kiosk tablet or a visitor's phone (decisions 0090, 0094): both clocks.
  recordedOffline: 'Recorded offline {recorded} (the device’s clock), received at {received}',
  // A sign-out kept with no signal on a visitor's phone (decision 0094): both clocks.
  signedOutOffline: 'Signed out offline {recorded} (the phone’s clock), received at {received}',
  signedOut: 'Signed out',
  language: 'Language',
  answers: 'Answers',
  noAnswer: '(not answered)',
  screeningPassed: 'Passed screening',
  yes: 'Yes',
  no: 'No',
  signatures: 'Signatures',
  revision: 'revision {n}',
  signedAt: 'Signed {at}',
  typedOnly: 'Signed by typing their name',
  fingerprint: 'Wording fingerprint (SHA-256)',
  covered: 'Covered by an earlier signature',
  coveredBy: 'Covered by signature on {date}',
  coveredRecord: 'Signed in visit record {id}',
  videoWatched: 'Safety video watched, version {n}, {at}',
  'video.invite': 'On the invite page, before arriving',
  'video.gate': 'At the gate',
  'video.phone': 'On their own phone, from the code at the gate',
  'video.earlier': 'On an earlier visit, with the same phone',
  'csv.covered': 'Agreements covered by an earlier signature',
  'csv.recordedOffline': 'Recorded offline (the device’s clock)',
  'csv.signedOutOffline': 'Signed out offline (the phone’s clock)',
  appendix: 'Agreement wording',
  page: 'Page {n} of {total}',
  visitId: 'Record',
  'language.en': 'English',
  'language.es': 'Spanish',
  'status.onSite': 'Still on site',
  'status.self': 'Signed out themselves',
  'status.host': 'Signed out by {name}',
  'status.hostUnknown': 'Signed out by staff',
  'status.replaced': 'Closed when they signed in again',
  'status.auto': 'Closed automatically (departure time not recorded)',
  // The spreadsheet's column headings.
  'csv.signedIn': 'Signed in',
  'csv.signedOut': 'Signed out',
  'csv.status': 'How the visit ended',
  'csv.timezone': 'Time zone',
  'csv.firstName': 'First name',
  'csv.lastName': 'Last name',
  'csv.company': 'Company',
  'csv.email': 'Email',
  'csv.phone': 'Phone',
  'csv.type': 'Visitor type',
  'csv.location': 'Location',
  'csv.host': 'Visiting',
  'csv.language': 'Language',
  'csv.answers': 'Answers',
  'csv.agreements': 'Agreements signed',
  'csv.id': 'Record',
  'csv.documents': 'Documents',
  documents: 'Documents',
  'document.insurance': 'Certificate of insurance',
  'document.current': 'current, expires {date}',
  'document.expired': 'expired {date}',
  'document.missing': 'not given',
  'document.addedLater': 'added later by {name} on {date}, {state}',
  'document.goodUntil': 'good until {date}',
  'document.notGivenAtSignIn': '(not given at sign-in)',
  'document.expiredAtSignIn': '(expired at sign-in, {date})',
  // Records from the site's previous system (decision 0060).
  'previous.title': 'Records from your previous system',
  'previous.note':
    'These records were uploaded by the site from its previous system. Entrisa did not capture them and cannot verify their contents.',
  'previous.covers': 'Covers {from} to {to}',
  'previous.noDates': 'Dates covered not given',
  'previous.uploaded': 'Uploaded {date} by {name}',
  'previous.fingerprint': 'File fingerprint (SHA-256)',
  // Paper sheets added after a paper day (decision 0087).
  'paper.title': 'Paper backup, not signed evidence',
  'paper.note':
    'The site filled in these sheets on paper and later added a photo or scan of each to Entrisa. No one signed them in Entrisa, and they are not counted as visits. The fingerprint shows whether a file has changed since it was added.',
  'paper.covers': 'Covers {from} to {to}',
  'paper.coversDay': 'Covers {from}',
  'paper.added': 'Added {date} by {name}',
  'paper.names': 'Names typed from the sheet ({n}): {names}',
  'paper.noNames': 'No names typed from the sheet',
  'paper.fingerprint': 'File fingerprint (SHA-256)',
  'cover.paper': 'Paper backup sheets: {n} (not counted as visits)',
  // Rows read from paper sheets and confirmed by the site (decision 0110).
  'scanned.title': 'Scanned paper records — not digitally signed',
  'scanned.note':
    "These rows were read from the site's paper sign-in sheets and confirmed by the site. No one signed them in Entrisa, and they are not counted as visits.",
  'scanned.label': 'Scanned paper record (not digitally signed in Entrisa)',
  'scanned.sheet': 'Sheet covering {from} to {to}',
  'scanned.sheetDay': 'Sheet covering {from}',
  'scanned.confirmed': 'Rows confirmed {date} by {name}',
  'scanned.company': 'Company',
  'scanned.host': 'Host',
  'scanned.in': 'In',
  'scanned.out': 'Out',
  'scanned.fingerprint': 'Sheet file fingerprint (SHA-256)',
  // The cover's summary (decision 0070): counts, never reasons or names.
  'cover.summary': 'Summary',
  'cover.byType': 'Visits by visitor type',
  'cover.documents': 'Certificates missing or expired at sign-in: {n}',
  'cover.refused': 'Sign-ins refused: {n}',
  'cover.refusedNote':
    'A count of check-ins stopped at the door. The answers given are never kept.',
  'cover.rollCalls': 'Roll calls held: {n}',
  // The records seal (decision 0082) and the auditor's link.
  'seal.title': 'Records seal',
  'seal.newest': 'Newest seal, for {day}:',
  'seal.note':
    'Each night Entrisa makes a SHA-256 fingerprint of the day’s signatures, agreement wording, documents, paper sheets added and audit log, chained to the day before. A record changed afterwards would no longer match its seal: the records are tamper-evident. Unless they turn it off, the site’s owners get the week’s seals by email each Monday: a copy kept outside Entrisa.',
  'seal.after': 'Days after {day} are not sealed yet.',
  'seal.none': 'No seal yet. The first is made the night after the site’s first day.',
  generatedByAuditor: 'an auditor’s link from {name}',
  'cover.sample':
    'Sample packet. The site, the visitors and everything they signed are made up, to show what a real packet holds.',
  // Roll calls (decision 0018), in the packet and their own spreadsheet.
  'rollCalls.title': 'Roll calls',
  'rollCall.started': 'Roll call started {at} by {name}',
  'rollCall.accounted': '{n} of {total} accounted for',
  'rollCall.finished': 'Finished {at} by {name}',
  'rollCall.open': 'Not finished when this packet was made',
  'rollCall.nobody': 'Nobody was signed in when it started.',
  'rollCall.markedBy': 'Accounted for {at} by {name}',
  'rollCall.notMarked': 'Not marked accounted for',
  'rollCallCsv.started': 'Roll call started',
  'rollCallCsv.startedBy': 'Started by',
  'rollCallCsv.finished': 'Finished',
  'rollCallCsv.finishedBy': 'Finished by',
  'rollCallCsv.accounted': 'Accounted for',
  'rollCallCsv.total': 'On the list',
  'rollCallCsv.firstName': 'First name',
  'rollCallCsv.lastName': 'Last name',
  'rollCallCsv.company': 'Company',
  'rollCallCsv.type': 'Visitor type',
  'rollCallCsv.markedAt': 'Marked accounted for',
  'rollCallCsv.markedBy': 'Marked by',
  'rollCallCsv.timezone': 'Time zone',
  'rollCallCsv.rollCallId': 'Roll call',
  'rollCallCsv.visitId': 'Visit record',
};

export type ExportLabel = keyof typeof en;

const es: Record<ExportLabel, string> = {
  title: 'Registro de visitas',
  range: 'Visitas del {from} al {to}',
  generated: 'Generado el {at} por {name}',
  'visits.one': '{n} visita',
  'visits.other': '{n} visitas',
  'signatures.one': '{n} firma',
  'signatures.other': '{n} firmas',
  howToVerify:
    'Cada firma lleva la huella SHA-256 del texto exacto que se firmó. El texto se reproduce completo al final de este documento; su huella puede recalcularse a partir del título y el texto (el título, una línea en blanco y luego el texto).',
  timesIn: 'Las horas se muestran en la zona horaria local de cada sitio.',
  none: 'No hubo visitas en este periodo.',
  visitorType: 'Tipo de visitante',
  company: 'Empresa',
  location: 'Ubicación',
  host: 'Visita a',
  contact: 'Contacto',
  signedIn: 'Entrada',
  // es: needs a native read
  recordedOffline:
    'Registrado sin conexión {recorded} (reloj del dispositivo), recibido a las {received}',
  // es: needs a native read
  signedOutOffline:
    'Salida registrada sin conexión {recorded} (reloj del teléfono), recibida a las {received}',
  signedOut: 'Salida',
  language: 'Idioma',
  answers: 'Respuestas',
  noAnswer: '(sin respuesta)',
  screeningPassed: 'Pasó las preguntas de salud',
  yes: 'Sí',
  no: 'No',
  signatures: 'Firmas',
  revision: 'versión {n}',
  signedAt: 'Firmado el {at}',
  typedOnly: 'Firmó escribiendo su nombre',
  fingerprint: 'Huella del texto (SHA-256)',
  covered: 'Cubiertos por una firma anterior',
  coveredBy: 'Cubierto por la firma del {date}',
  coveredRecord: 'Firmado en la visita con registro {id}',
  // es: needs a native read
  videoWatched: 'Video de seguridad visto, versión {n}, {at}',
  // es: needs a native read
  'video.invite': 'En la página de la invitación, antes de llegar',
  // es: needs a native read
  'video.gate': 'En la entrada',
  // es: needs a native read
  'video.phone': 'En su propio teléfono, con el código de la entrada',
  // es: needs a native read
  'video.earlier': 'En una visita anterior, con el mismo teléfono',
  'csv.covered': 'Acuerdos cubiertos por una firma anterior',
  // es: needs a native read
  'csv.recordedOffline': 'Registrado sin conexión (reloj del dispositivo)',
  // es: needs a native read
  'csv.signedOutOffline': 'Salida registrada sin conexión (reloj del teléfono)',
  appendix: 'Texto de los acuerdos',
  page: 'Página {n} de {total}',
  visitId: 'Registro',
  'language.en': 'Inglés',
  'language.es': 'Español',
  'status.onSite': 'Todavía en el sitio',
  'status.self': 'Registró su salida',
  'status.host': 'Salida registrada por {name}',
  'status.hostUnknown': 'Salida registrada por el personal',
  'status.replaced': 'Cerrada al volver a registrarse',
  'status.auto': 'Cerrada automáticamente (no se registró la hora de salida)',
  'csv.signedIn': 'Entrada',
  'csv.signedOut': 'Salida',
  'csv.status': 'Cómo terminó la visita',
  'csv.timezone': 'Zona horaria',
  'csv.firstName': 'Nombre',
  'csv.lastName': 'Apellido',
  'csv.company': 'Empresa',
  'csv.email': 'Correo electrónico',
  'csv.phone': 'Teléfono',
  'csv.type': 'Tipo de visitante',
  'csv.location': 'Ubicación',
  'csv.host': 'Visita a',
  'csv.language': 'Idioma',
  'csv.answers': 'Respuestas',
  'csv.agreements': 'Acuerdos firmados',
  'csv.id': 'Registro',
  'csv.documents': 'Documentos',
  documents: 'Documentos',
  'document.insurance': 'Certificado de seguro',
  'document.current': 'vigente, vence el {date}',
  'document.expired': 'vencido el {date}',
  'document.missing': 'no se indicó',
  'document.addedLater': 'agregado después por {name} el {date}, {state}',
  'document.goodUntil': 'vigente hasta el {date}',
  'document.notGivenAtSignIn': '(no se indicó al registrarse)',
  'document.expiredAtSignIn': '(vencido al registrarse, {date})',
  'previous.title': 'Registros de su sistema anterior',
  'previous.note':
    'Estos registros los subió el sitio desde su sistema anterior. Entrisa no los capturó y no puede verificar su contenido.',
  'previous.covers': 'Cubre del {from} al {to}',
  'previous.noDates': 'No se indicaron las fechas que cubre',
  'previous.uploaded': 'Subido el {date} por {name}',
  'previous.fingerprint': 'Huella del archivo (SHA-256)',
  // es: needs a native read (paper sheets, decision 0087)
  'paper.title': 'Respaldo en papel, no es evidencia firmada',
  'paper.note':
    'El sitio llenó estas hojas en papel y después agregó a Entrisa una foto o un escaneo de cada una. Nadie las firmó en Entrisa y no se cuentan como visitas. La huella muestra si un archivo cambió desde que se agregó.',
  'paper.covers': 'Cubre del {from} al {to}',
  'paper.coversDay': 'Cubre el {from}',
  'paper.added': 'Agregada el {date} por {name}',
  'paper.names': 'Nombres escritos de la hoja ({n}): {names}',
  'paper.noNames': 'No se escribieron nombres de la hoja',
  'paper.fingerprint': 'Huella del archivo (SHA-256)',
  'cover.paper': 'Hojas de respaldo en papel: {n} (no se cuentan como visitas)',
  // es: needs a native read (rows read from paper sheets, decision 0110)
  'scanned.title': 'Registros en papel escaneados — no firmados digitalmente',
  // es: needs a native read
  'scanned.note':
    'Estas filas se leyeron de las hojas de registro en papel del sitio y el sitio las confirmó. Nadie las firmó en Entrisa y no se cuentan como visitas.',
  // es: needs a native read
  'scanned.label': 'Registro en papel escaneado (no firmado digitalmente en Entrisa)',
  // es: needs a native read
  'scanned.sheet': 'Hoja que cubre del {from} al {to}',
  // es: needs a native read
  'scanned.sheetDay': 'Hoja que cubre el {from}',
  // es: needs a native read
  'scanned.confirmed': 'Filas confirmadas el {date} por {name}',
  // es: needs a native read
  'scanned.company': 'Empresa',
  // es: needs a native read
  'scanned.host': 'Anfitrión',
  // es: needs a native read
  'scanned.in': 'Entrada',
  // es: needs a native read
  'scanned.out': 'Salida',
  // es: needs a native read
  'scanned.fingerprint': 'Huella del archivo de la hoja (SHA-256)',
  // es: needs a native read (the cover's summary and the roll calls, below)
  'cover.summary': 'Resumen',
  'cover.byType': 'Visitas por tipo de visitante',
  'cover.documents': 'Certificados faltantes o vencidos al registrarse: {n}',
  'cover.refused': 'Registros rechazados: {n}',
  'cover.refusedNote':
    'Cuántas entradas se detuvieron en la puerta. Las respuestas dadas nunca se guardan.',
  'cover.rollCalls': 'Pases de lista realizados: {n}',
  // es: needs a native read (the records seal and the auditor's link)
  'seal.title': 'Sello de los registros',
  'seal.newest': 'Sello más reciente, del {day}:',
  // es: needs a native read (the last sentence, decision 0085)
  'seal.note':
    'Cada noche Entrisa calcula una huella SHA-256 de las firmas, los textos de los acuerdos, los documentos, las hojas en papel agregadas y el registro de auditoría del día, encadenada a la del día anterior. Un registro cambiado después ya no coincidiría con su sello: los registros muestran cualquier alteración. Salvo que lo desactiven, los dueños del sitio reciben cada lunes por correo los sellos de la semana: una copia que queda fuera de Entrisa.',
  'seal.after': 'Los días después del {day} aún no tienen sello.',
  'seal.none': 'Aún no hay sello. El primero se calcula la noche después del primer día del sitio.',
  generatedByAuditor: 'un enlace para auditor de {name}',
  'cover.sample':
    'Paquete de muestra. El sitio, los visitantes y todo lo que firmaron son inventados, para mostrar lo que contiene un paquete real.',
  'rollCalls.title': 'Pases de lista',
  'rollCall.started': 'Pase de lista iniciado el {at} por {name}',
  'rollCall.accounted': '{n} de {total} localizados',
  'rollCall.finished': 'Terminado el {at} por {name}',
  'rollCall.open': 'No había terminado cuando se generó este paquete',
  'rollCall.nobody': 'No había nadie registrado cuando empezó.',
  'rollCall.markedBy': 'Localizado el {at} por {name}',
  'rollCall.notMarked': 'No se marcó como localizado',
  'rollCallCsv.started': 'Inicio del pase de lista',
  'rollCallCsv.startedBy': 'Iniciado por',
  'rollCallCsv.finished': 'Terminado',
  'rollCallCsv.finishedBy': 'Terminado por',
  'rollCallCsv.accounted': 'Localizados',
  'rollCallCsv.total': 'En la lista',
  'rollCallCsv.firstName': 'Nombre',
  'rollCallCsv.lastName': 'Apellido',
  'rollCallCsv.company': 'Empresa',
  'rollCallCsv.type': 'Tipo de visitante',
  'rollCallCsv.markedAt': 'Marcado como localizado',
  'rollCallCsv.markedBy': 'Marcado por',
  'rollCallCsv.timezone': 'Zona horaria',
  'rollCallCsv.rollCallId': 'Pase de lista',
  'rollCallCsv.visitId': 'Registro de visita',
};

const catalogs: Record<Language, Record<ExportLabel, string>> = { en, es };

/** Both catalogs, for the placeholder check (test/invariants/placeholders.test.ts). */
export const EXPORT_LABELS = { en, es } as const;

export type Translate = (key: ExportLabel, values?: Record<string, string | number>) => string;

export function translator(language: Language): Translate {
  const catalog = catalogs[language];
  return (key, values) =>
    catalog[key].replace(/\{(\w+)\}/g, (match, name: string) =>
      values && name in values ? String(values[name]) : match,
    );
}

/** "1 visit · 2 signatures", with each count's plural chosen by the language's own rules. */
export function countsText(
  t: Translate,
  language: Language,
  visits: number,
  signatures: number,
): string {
  const rules = new Intl.PluralRules(language);
  const form = (n: number) => (rules.select(n) === 'one' ? 'one' : 'other');
  return `${t(`visits.${form(visits)}`, { n: visits })} · ${t(`signatures.${form(signatures)}`, { n: signatures })}`;
}

export function statusText(
  t: Translate,
  v: { signedOutMethod: SignedOutMethod | null; signedOutBy: string | null },
): string {
  switch (v.signedOutMethod) {
    case null:
      return t('status.onSite');
    case 'self':
      return t('status.self');
    case 'host':
      return v.signedOutBy ? t('status.host', { name: v.signedOutBy }) : t('status.hostUnknown');
    case 'replaced':
      return t('status.replaced');
    case 'auto':
      return t('status.auto');
  }
}

/** A time at a site, in its own zone, with the zone named so the reader is never left guessing. */
export function siteTime(language: Language, timezone: string, at: Date): string {
  // (dateStyle cannot be combined with timeZoneName, so the parts are spelled out.)
  return new Intl.DateTimeFormat(language, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    timeZone: timezone,
    timeZoneName: 'short',
  }).format(at);
}

/** A sortable local time for a spreadsheet: 2026-12-07 14:05. */
export function sheetTime(timezone: string, at: Date): string {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  );
  return `${parts.year}-${parts.month}-${parts.day} ${parts.hour}:${parts.minute}`;
}

export function answerText(
  t: Translate,
  language: Language,
  a: {
    answer: string | null;
    answerLabel?: LocalizedText | undefined;
    screening?: 'passed' | undefined;
  },
): string {
  if (a.screening) return t('screeningPassed');
  if (a.answerLabel) return localize(a.answerLabel, language);
  if (a.answer === 'yes') return t('yes');
  if (a.answer === 'no') return t('no');
  return a.answer ?? t('noAnswer');
}

/**
 * One document's standing on a visit, in words: "Certificate of insurance:
 * expired 2026-11-30". A file staff added later says both facts (decision
 * 0045): "Certificate of insurance: added later by Pat Admin on 2026-12-12,
 * good until 2027-06-30 (not given at sign-in)".
 */
export function documentText(
  t: Translate,
  d: {
    kind: 'insurance';
    status: 'current' | 'expired' | 'missing';
    expiresOn: string | null;
    source?: 'sign_in' | 'staff_later';
    addedByName?: string | null;
    addedAt?: string | null;
    atSignIn?: 'current' | 'expired' | 'missing';
    atSignInExpiresOn?: string | null;
  },
  timezone = 'UTC',
): string {
  const label = t(`document.${d.kind}`);
  if (d.source === 'staff_later' && d.addedAt && d.expiresOn) {
    const state =
      d.status === 'current'
        ? t('document.goodUntil', { date: d.expiresOn })
        : t('document.expired', { date: d.expiresOn });
    const before =
      d.atSignIn === 'expired' && d.atSignInExpiresOn
        ? t('document.expiredAtSignIn', { date: d.atSignInExpiresOn })
        : t('document.notGivenAtSignIn');
    const added = t('document.addedLater', {
      name: d.addedByName ?? '?',
      date: siteDay(timezone, new Date(d.addedAt)),
      state,
    });
    return `${label}: ${added} ${before}`;
  }
  const state =
    d.status === 'missing' || !d.expiresOn
      ? t('document.missing')
      : t(d.status === 'current' ? 'document.current' : 'document.expired', { date: d.expiresOn });
  return `${label}: ${state}`;
}

/** A day in a site's own time zone, as YYYY-MM-DD, like a document's expiry. */
export function siteDay(timezone: string, at: Date): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: timezone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(at);
}
