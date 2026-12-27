// The solution pages (decision 0051): one template, eight pages, one for each
// problem a buyer searches for (two of them, decision 0107, a buyer's question
// in their own words). Each says what happens at the entrance, step by
// step, naming the screens a site really sees; what the site gets; the price;
// and a few questions, with the FAQ data built from the same words.
//
// Every line is something the product does today (docs/brief.md, "What it does
// today"). Prices and the trial come from PRICES and TRIAL_DAYS, and the other
// numbers from the code that decides them. The pages are English (decision
// 0043); every string has its Spanish waiting, and a test keeps each pair whole.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { HORIZON_DAYS, STEP_MINUTES } from '../domain/slots.ts';
import { DOCUMENT_REMINDER_DAYS } from '../jobs.ts';
import { HOW_IT_WORKS } from './how-it-works.gen.ts';
import { escapeHtml, type JsonLdNode, layout, softwareApplication } from './pages.ts';
import { publicPage } from './registry.ts';

/** One public string, in English and Spanish. */
export interface Text {
  readonly en: string;
  readonly es: string;
}

/** Which switch a page needs: the dock page exists only while scheduling is on. */
export type SolutionFlag = 'scheduling';

export interface Solution {
  /** The page's path on the website; its slug (the path without "/") tags the
   * sign-up link. */
  path: string;
  flag?: SolutionFlag;
  /** Its short name: the breadcrumb, the footer and /llms.txt. */
  name: Text;
  title: Text;
  description: Text;
  h1: Text;
  /** Two sentences under the H1. */
  lead: Text;
  /** "What happens at your entrance": four steps, each naming real screens. HTML. */
  steps: readonly Text[];
  /** HTML after the steps: a source, a table, what it is not. */
  after?: readonly Text[];
  figure: { file: string; width: number; height: number; alt: Text; caption: Text };
  /** "What you get": five to seven lines, each true today. HTML. */
  get: readonly Text[];
  /** Three to five questions. Answers are HTML; the FAQ data gets their text. */
  faq: readonly { q: Text; a: Text }[];
}

const P = COMPANY.product;
const MONTHLY = `$${String(PRICES.monthly)}`;
const YEARLY = `$${String(PRICES.yearly)}`;
const TRIAL = String(TRIAL_DAYS);
const REMIND = String(DOCUMENT_REMINDER_DAYS);

/** The source a page names for the food pack's health questions. */
export const FDA_PERSONNEL_RULE =
  'https://www.ecfr.gov/current/title-21/chapter-I/subchapter-B/part-117/subpart-B/section-117.10';

/** The words every solution page shares. */
// es: needs a native read
export const SOLUTION_TEXT = {
  home: { en: 'Home', es: 'Inicio' },
  breadcrumb: { en: 'Breadcrumb', es: 'Ruta de navegación' },
  gate: { en: 'What happens at your entrance', es: 'Qué pasa en su entrada' },
  watch: { en: 'Watch the 1-minute video', es: 'Vea el video de 1 minuto' },
  get: { en: 'What you get', es: 'Lo que recibe' },
  price: { en: 'Price', es: 'Precio' },
  priceLine: {
    en: `<strong>${MONTHLY} a month or ${YEARLY} a year, per location.</strong> Everything on this page is included.`,
    es: `<strong>${MONTHLY} USD al mes o ${YEARLY} USD al año, por ubicación.</strong> Todo lo de esta página está incluido.`,
  },
  trialLine: {
    en: `${TRIAL}-day free trial. A payment method is required to start; you are not charged until the trial ends, and you can cancel any time before then. Prices in US dollars, plus any tax that applies.`,
    es: `Prueba gratis de ${TRIAL} días. Se requiere un método de pago para empezar; no se le cobra hasta que termine la prueba, y puede cancelar en cualquier momento antes. Precios en dólares estadounidenses, más los impuestos que apliquen.`,
  },
  questions: { en: 'Questions', es: 'Preguntas' },
  start: { en: 'Start free trial', es: 'Empiece la prueba gratis' },
  demo: { en: 'Try the live demo', es: 'Pruebe la demostración en vivo' },
  pricing: { en: 'See pricing details', es: 'Ver los detalles del precio' },
  dockLink: {
    en: 'Carriers can also book a time from your booking link and get a check-in code to type at the dock: see <a href="/dock-scheduling">appointment &amp; delivery scheduling</a>.',
    es: 'Los transportistas también pueden reservar una hora desde su enlace de citas y recibir un código para escribir en el andén: vea <a href="/dock-scheduling">citas y entregas programadas</a>.',
  },
  sheetLine: {
    en: 'Still on paper for now? Use the free <a href="{path}">{name}</a>.',
    es: '¿Todavía en papel? Use la <a href="{path}">{name}</a> gratis.',
  },
} as const satisfies Record<string, Text>;

// The six pages. Titles and descriptions are exactly as reviewed (PR A).
export const SOLUTIONS: readonly Solution[] = [
  // es: needs a native read
  {
    path: '/food-plant-visitor-sign-in',
    name: {
      en: 'Food plant visitor sign-in',
      es: 'Registro de visitantes para plantas de alimentos',
    },
    title: {
      en: `Food Plant Visitor Sign-In & Illness Screening | ${P}`,
      es: `Registro de visitantes y preguntas de salud para plantas de alimentos | ${P}`,
    },
    description: {
      en: 'QR visitor sign-in for food, beverage and supplement plants: illness questions that stop entry, signed GMP rules, and one-PDF audit records.',
      es: 'Registro de visitantes con código QR para plantas de alimentos, bebidas y suplementos: preguntas de salud que detienen la entrada, reglas BPM firmadas y registros de auditoría en un PDF.',
    },
    h1: {
      en: 'Visitor sign-in for food plants that stops sick visitors at the door',
      es: 'Registro de visitantes para plantas de alimentos que detiene en la puerta a quien llega enfermo',
    },
    lead: {
      en: `Visitors, contractors and drivers scan a QR code at your door, answer your health questions and sign your food safety rules on their own phone. ${P} helps you keep the visitor records SQF, BRCGS, FDA, and CFIA auditors ask for, without a paper book or a lobby kiosk.`,
      es: `Visitantes, contratistas y conductores escanean un código QR en su puerta, responden sus preguntas de salud y firman sus reglas de inocuidad en su propio teléfono. ${P} le ayuda a guardar los registros de visitantes que piden los auditores de SQF, BRCGS, la FDA y la CFIA, sin libro de papel ni quiosco en la recepción.`,
    },
    steps: [
      {
        en: '<strong>They scan your poster.</strong> You print it from <strong>QR code</strong> → <strong>Print poster</strong>. On their phone, the first screen asks “What brings you here?”: Visitor, Contractor or Driver.',
        es: '<strong>Escanean su cartel.</strong> Usted lo imprime desde <strong>Código QR</strong> → <strong>Imprimir cartel</strong>. En su teléfono, la primera pantalla pregunta “¿Qué le trae por aquí?”: Visitante, Contratista o Conductor.',
      },
      {
        en: '<strong>They answer the health questions.</strong> The food pack asks about vomiting, diarrhea, fever, yellow skin or eyes, or a sore throat with fever in the last 48 hours, and about cuts or sores that are not covered. A “yes” stops sign-in and shows your site’s own message, and the refusal is recorded.',
        es: '<strong>Responden las preguntas de salud.</strong> El paquete para alimentos pregunta por vómito, diarrea, fiebre, piel u ojos amarillos, o dolor de garganta con fiebre en las últimas 48 horas, y por cortadas o llagas que no estén cubiertas. Un “sí” detiene el registro y muestra el mensaje de su propio sitio, y el rechazo queda registrado.',
      },
      {
        en: '<strong>They sign your rules.</strong> They read your food safety rules in English or Spanish and sign by drawing or typing their name. The exact words they signed are kept with the signature.',
        es: '<strong>Firman sus reglas.</strong> Leen sus reglas de inocuidad en inglés o en español y firman dibujando o escribiendo su nombre. Las palabras exactas que firmaron se guardan con la firma.',
      },
      {
        en: '<strong>You see them, and keep the record.</strong> Their <strong>Visitor pass</strong> is on their phone, and they appear in <strong>On site now</strong>. For an audit, open <strong>Visit log</strong> → <strong>Records for an auditor</strong> and download one PDF for any range up to a year.',
        es: '<strong>Usted los ve y guarda el registro.</strong> Su <strong>pase de visitante</strong> queda en su teléfono, y aparecen en <strong>En el sitio ahora</strong>. Para una auditoría, abra <strong>Registro de visitas</strong> → <strong>Registros para un auditor</strong> y descargue un PDF para cualquier periodo de hasta un año.',
      },
    ],
    after: [
      {
        en: `The food pack’s health questions are written around <a href="${FDA_PERSONNEL_RULE}">FDA’s personnel rule</a>, and you can change them in <strong>Setup</strong> → <strong>Visitor types</strong>. ${P} records that each visitor passed, with the version of the questions they were asked, and records each refusal. Your food safety plan decides what to ask.`,
        es: `Las preguntas de salud del paquete para alimentos se basan en <a href="${FDA_PERSONNEL_RULE}">la regla de personal de la FDA</a>, y puede cambiarlas en <strong>Configuración</strong> → <strong>Tipos de visitante</strong>. ${P} registra que cada visitante pasó, con la versión de las preguntas que se le hicieron, y registra cada rechazo. Su plan de inocuidad decide qué preguntar.`,
      },
    ],
    figure: {
      file: '/guides/quickstart-visitor-first-screen.png',
      width: 780,
      height: 900,
      alt: {
        en: 'A phone showing the first step of the visitor sign-in: “What brings you here?” with the choices Visitor, Contractor and Driver.',
        es: 'Un teléfono con el primer paso del registro: “¿Qué le trae por aquí?” con las opciones Visitante, Contratista y Conductor.',
      },
      caption: {
        en: 'Sample data: the first screen a visitor sees after scanning the poster.',
        es: 'Datos de ejemplo: la primera pantalla que ve un visitante después de escanear el cartel.',
      },
    },
    get: [
      {
        en: 'Health questions that stop entry on a “yes”, with your site’s own message, and each refusal recorded.',
        es: 'Preguntas de salud que detienen la entrada con un “sí”, con el mensaje de su sitio, y cada rechazo registrado.',
      },
      {
        en: 'Food safety, contractor and driver rules, signed in English or Spanish, with the exact words kept.',
        es: 'Reglas de inocuidad, para contratistas y para conductores, firmadas en inglés o en español, con las palabras exactas guardadas.',
      },
      {
        en: 'Contractors’ certificates of insurance, reused while current and flagged when expired or missing.',
        es: 'Certificados de seguro de los contratistas, reutilizados mientras estén vigentes y señalados cuando estén vencidos o falten.',
      },
      {
        en: 'A live <strong>On site now</strong> list, printable for an evacuation, and a roll call that works offline.',
        es: 'Una lista en vivo de <strong>En el sitio ahora</strong>, que se puede imprimir para una evacuación, y un pase de lista que funciona sin conexión.',
      },
      {
        en: 'An audit PDF and a spreadsheet for any range up to a year, one click each.',
        es: 'Un PDF de auditoría y una hoja de cálculo para cualquier periodo de hasta un año, con un clic cada uno.',
      },
      {
        en: 'Records kept for 1 to 7 years, as you choose (2 unless you change it).',
        es: 'Registros guardados de 1 a 7 años, como usted elija (2 si no lo cambia).',
      },
    ],
    faq: [
      {
        q: {
          en: 'Will this get us through an SQF audit?',
          es: '¿Esto nos hace pasar una auditoría de SQF?',
        },
        a: {
          en: `No software can promise that. ${P} keeps the visitor and contractor records, signed rules and screening results (passed or stopped, never the answers) that auditors usually ask to see. Your program and your auditor decide the rest.`,
          es: `Ningún software puede prometer eso. ${P} guarda los registros de visitantes y contratistas, las reglas firmadas y los resultados de las preguntas de salud (pasó o se detuvo, nunca las respuestas) que los auditores suelen pedir. Su programa y su auditor deciden el resto.`,
        },
      },
      {
        q: {
          en: 'Can a visitor sign in without a phone?',
          es: '¿Puede registrarse un visitante sin teléfono?',
        },
        a: {
          en: 'Yes, if your site sets up a tablet at the door (<strong>QR code</strong> → <strong>Tablet at the door</strong>); it resets after every visitor. Otherwise, a member of staff can open your sign-in link on their own phone and sign the visitor in there.',
          es: 'Sí, si su sitio pone una tableta en la puerta (<strong>Código QR</strong> → <strong>Tableta en la puerta</strong>); se reinicia después de cada visitante. Si no, alguien del personal puede abrir su enlace de registro en su propio teléfono y registrar ahí al visitante.',
        },
      },
      {
        q: { en: 'Is it in Spanish?', es: '¿Está en español?' },
        a: {
          en: 'Yes. Every screen a visitor sees, the food pack’s questions and rules, and the entrance poster are in English and Spanish. Each signature keeps the language and the exact words signed.',
          es: 'Sí. Todas las pantallas que ve un visitante, las preguntas y reglas del paquete para alimentos y el cartel de la entrada están en inglés y en español. Cada firma guarda el idioma y las palabras exactas firmadas.',
        },
      },
      {
        q: { en: 'How long are records kept?', es: '¿Cuánto tiempo se guardan los registros?' },
        a: {
          en: 'From 1 to 7 years, as you choose in <strong>Setup</strong> → <strong>Records</strong> (2 unless you change it). Older records are deleted every night.',
          es: 'De 1 a 7 años, como elija en <strong>Configuración</strong> → <strong>Registros</strong> (2 si no lo cambia). Los registros más antiguos se eliminan cada noche.',
        },
      },
    ],
  },

  // es: needs a native read
  {
    path: '/visitor-management-for-manufacturing',
    name: {
      en: 'Manufacturing visitor sign-in',
      es: 'Registro de visitantes para manufactura',
    },
    title: {
      en: `Visitor Management for Manufacturing Plants | ${P}`,
      es: `Control de visitantes para plantas de manufactura | ${P}`,
    },
    description: {
      en: "Visitor and contractor sign-in for manufacturing plants: safety rules signed on the visitor's phone, live on-site list, roll call and audit PDF.",
      es: 'Registro de visitantes y contratistas para plantas de manufactura: reglas de seguridad firmadas en el teléfono del visitante, lista en vivo, pase de lista y PDF de auditoría.',
    },
    h1: {
      en: 'Visitor management for manufacturing plants, without a lobby kiosk',
      es: 'Control de visitantes para plantas de manufactura, sin quiosco en la recepción',
    },
    lead: {
      en: 'Visitors, contractors and drivers sign in on their own phone from a QR poster, answer your questions and sign your safety rules before they walk onto the floor. You see who is on site from any staff phone, and every visit is kept with the exact words signed.',
      es: 'Visitantes, contratistas y conductores se registran en su propio teléfono desde un cartel con código QR, responden sus preguntas y firman sus reglas de seguridad antes de entrar a la planta. Usted ve quién está en el sitio desde cualquier teléfono del personal, y cada visita se guarda con las palabras exactas firmadas.',
    },
    steps: [
      {
        en: '<strong>They scan your poster</strong> and choose Visitor, Contractor or Driver on the first screen, “What brings you here?”.',
        es: '<strong>Escanean su cartel</strong> y eligen Visitante, Contratista o Conductor en la primera pantalla, “¿Qué le trae por aquí?”.',
      },
      {
        en: '<strong>They answer the questions for their type.</strong> Visitors say whether they will go into operating areas. Contractors say where they will work and whether the job needs a permit or lockout, then add their certificate of insurance. Drivers say whether they are picking up or delivering.',
        es: '<strong>Responden las preguntas de su tipo.</strong> Los visitantes dicen si van a entrar a áreas de operación. Los contratistas dicen dónde van a trabajar y si el trabajo necesita permiso o bloqueo, y luego agregan su certificado de seguro. Los conductores dicen si vienen a recoger o a entregar.',
      },
      {
        en: '<strong>They sign your rules</strong> in English or Spanish: the site safety rules (protective equipment, walkways, forklifts) and, for contractors, the contractor rules (permits, and lockout/tagout with their own lock and tag).',
        es: '<strong>Firman sus reglas</strong> en inglés o en español: las reglas de seguridad del sitio (equipo de protección, pasillos, montacargas) y, para contratistas, las reglas para contratistas (permisos, y bloqueo y etiquetado con su propio candado y etiqueta).',
      },
      {
        en: '<strong>Their host gets an email,</strong> and you see them in <strong>On site now</strong>. In an alarm, start a <strong>Roll call</strong> from any staff phone. For an audit, download the PDF from <strong>Visit log</strong> → <strong>Records for an auditor</strong>.',
        es: '<strong>Su anfitrión recibe un correo,</strong> y usted los ve en <strong>En el sitio ahora</strong>. En una alarma, inicie un <strong>pase de lista</strong> desde cualquier teléfono del personal. Para una auditoría, descargue el PDF desde <strong>Registro de visitas</strong> → <strong>Registros para un auditor</strong>.',
      },
    ],
    figure: {
      file: '/guides/quickstart-roll-call.png',
      width: 970,
      height: 754,
      alt: {
        en: 'An evacuation roll call: 2 of 4 accounted for, with the two still missing listed first.',
        es: 'Un pase de lista de evacuación: 2 de 4 localizados, con los dos que faltan primero.',
      },
      caption: {
        en: 'Sample data: an evacuation roll call, tapping each person when found.',
        es: 'Datos de ejemplo: un pase de lista de evacuación, tocando a cada persona al encontrarla.',
      },
    },
    get: [
      {
        en: 'Visitor, contractor and driver sign-in, ready-made in the warehouse, 3PL and manufacturing pack.',
        es: 'Registro de visitantes, contratistas y conductores, listo en el paquete para almacenes, 3PL y manufactura.',
      },
      {
        en: 'Forklift, walkway and protective-equipment rules, and contractor rules for permits and lockout/tagout, all editable.',
        es: 'Reglas de montacargas, pasillos y equipo de protección, y reglas para contratistas sobre permisos y bloqueo y etiquetado, todas editables.',
      },
      {
        en: 'Certificates of insurance checked at sign-in: expired or missing ones are flagged, or stop sign-in if you choose.',
        es: 'Certificados de seguro revisados al registrarse: los vencidos o faltantes se señalan, o detienen el registro si usted lo elige.',
      },
      {
        en: 'A live <strong>On site now</strong> list from any staff phone, printable.',
        es: 'Una lista en vivo de <strong>En el sitio ahora</strong> desde cualquier teléfono del personal, que se puede imprimir.',
      },
      {
        en: 'An evacuation roll call shared across staff phones, that works offline and is kept as a drill record.',
        es: 'Un pase de lista de evacuación compartido entre los teléfonos del personal, que funciona sin conexión y se guarda como registro del simulacro.',
      },
      {
        en: 'An email to the host when their visitor arrives.',
        es: 'Un correo al anfitrión cuando llega su visitante.',
      },
      {
        en: 'An audit PDF and a spreadsheet for any range up to a year.',
        es: 'Un PDF de auditoría y una hoja de cálculo para cualquier periodo de hasta un año.',
      },
    ],
    faq: [
      {
        q: {
          en: 'Do we need a kiosk or a front desk?',
          es: '¿Necesitamos un quiosco o una recepción?',
        },
        a: {
          en: 'No. Visitors sign in on their own phone from the poster. If you want one, any tablet can be a kiosk from <strong>QR code</strong> → <strong>Tablet at the door</strong>.',
          es: 'No. Los visitantes se registran en su propio teléfono desde el cartel. Si quiere uno, cualquier tableta puede servir de quiosco desde <strong>Código QR</strong> → <strong>Tableta en la puerta</strong>.',
        },
      },
      {
        q: {
          en: 'Can we change the safety rules?',
          es: '¿Podemos cambiar las reglas de seguridad?',
        },
        a: {
          en: 'Yes, in <strong>Setup</strong> → <strong>Agreements</strong>, in English and Spanish. Each change is a new version; past signatures keep the words that were signed.',
          es: 'Sí, en <strong>Configuración</strong> → <strong>Acuerdos</strong>, en inglés y en español. Cada cambio es una versión nueva; las firmas anteriores guardan las palabras que se firmaron.',
        },
      },
      {
        q: { en: 'What happens in an evacuation?', es: '¿Qué pasa en una evacuación?' },
        a: {
          en: 'Anyone on your team taps <strong>Roll call</strong> on their phone and checks each person off as they are found. It works offline, and each roll call is kept as a drill record.',
          es: 'Cualquier persona de su equipo toca <strong>Pase de lista</strong> en su teléfono y marca a cada persona al encontrarla. Funciona sin conexión, y cada pase de lista se guarda como registro del simulacro.',
        },
      },
      {
        q: { en: 'Is it in Spanish?', es: '¿Está en español?' },
        a: {
          en: 'Yes. Every visitor screen, the pack’s questions and rules, and the poster are in English and Spanish, and rules can be signed in either.',
          es: 'Sí. Todas las pantallas del visitante, las preguntas y reglas del paquete y el cartel están en inglés y en español, y las reglas se pueden firmar en cualquiera de los dos.',
        },
      },
    ],
  },

  // es: needs a native read
  {
    path: '/contractor-sign-in',
    name: { en: 'Contractor sign-in', es: 'Registro de contratistas' },
    title: {
      en: `Contractor Sign-In App with Insurance Checks | ${P}`,
      es: `App de registro de contratistas con revisión de seguro | ${P}`,
    },
    description: {
      en: 'Contractors scan a QR code, sign your safety rules and upload a current certificate of insurance before they start. Expired ones are flagged.',
      es: 'Los contratistas escanean un código QR, firman sus reglas de seguridad y suben un certificado de seguro vigente antes de empezar. Los vencidos se señalan.',
    },
    h1: {
      en: 'Contractor sign-in that checks insurance before work starts',
      es: 'Registro de contratistas que revisa el seguro antes de empezar a trabajar',
    },
    lead: {
      en: 'Contractors scan a QR code at your entrance, sign your safety rules and add a current certificate of insurance on their own phone before work starts. Expired or missing certificates are flagged for your staff, or stop sign-in if your site chooses.',
      es: 'Los contratistas escanean un código QR en su entrada, firman sus reglas de seguridad y agregan un certificado de seguro vigente en su propio teléfono antes de empezar a trabajar. Los certificados vencidos o faltantes se señalan a su personal, o detienen el registro si su sitio lo elige.',
    },
    steps: [
      {
        en: '<strong>They scan your poster</strong> and choose Contractor on the first screen, “What brings you here?”.',
        es: '<strong>Escanean su cartel</strong> y eligen Contratista en la primera pantalla, “¿Qué le trae por aquí?”.',
      },
      {
        en: '<strong>They answer your contractor questions</strong>, such as where they will work and whether the job needs a permit or lockout.',
        es: '<strong>Responden sus preguntas para contratistas</strong>, como dónde van a trabajar y si el trabajo necesita permiso o bloqueo.',
      },
      {
        en: '<strong>They add their certificate of insurance:</strong> a photo or a PDF, and its expiration date. On their next visit from the same phone, the certificate on file is offered with one tap while it is current.',
        es: '<strong>Agregan su certificado de seguro:</strong> una foto o un PDF, y su fecha de vencimiento. En su siguiente visita desde el mismo teléfono, se ofrece con un toque el certificado en archivo mientras esté vigente.',
      },
      {
        en: '<strong>They sign your contractor rules</strong> and appear in <strong>On site now</strong>, marked “Insurance expired” or “No insurance on file” when it is.',
        es: '<strong>Firman sus reglas para contratistas</strong> y aparecen en <strong>En el sitio ahora</strong>, marcados “Seguro vencido” o “Sin seguro en archivo” cuando es así.',
      },
    ],
    after: [
      {
        en: 'If a contractor emails the certificate later, an owner or admin adds it from the visit with <strong>Add file</strong>. The record still shows how it stood at sign-in.',
        es: 'Si un contratista envía el certificado por correo más tarde, un propietario o administrador lo agrega desde la visita con <strong>Agregar archivo</strong>. El registro sigue mostrando cómo estaba al registrarse.',
      },
    ],
    figure: {
      file: '/guides/quickstart-on-site.png',
      width: 870,
      height: 734,
      alt: {
        en: 'The On site now list with four people signed in, each with their visitor type, company, host and arrival time.',
        es: 'La lista En el sitio ahora con cuatro personas registradas, cada una con su tipo de visitante, empresa, anfitrión y hora de llegada.',
      },
      caption: {
        en: 'Sample data: On site now, everyone signed in right now.',
        es: 'Datos de ejemplo: En el sitio ahora, todas las personas registradas en este momento.',
      },
    },
    get: [
      {
        en: 'The certificate of insurance collected on the contractor’s phone, as a photo or a PDF.',
        es: 'El certificado de seguro recibido en el teléfono del contratista, como foto o PDF.',
      },
      {
        en: 'One tap to reuse it on the next visit while it is current.',
        es: 'Un toque para reutilizarlo en la siguiente visita mientras esté vigente.',
      },
      {
        en: 'Expired or missing certificates flagged for staff, or sign-in stopped, as your site chooses.',
        es: 'Certificados vencidos o faltantes señalados al personal, o el registro detenido, como su sitio elija.',
      },
      {
        en: `An email to owners and admins ${REMIND} days before a certificate expires.`,
        es: `Un correo a los propietarios y administradores ${REMIND} días antes de que venza un certificado.`,
      },
      {
        en: 'A late certificate added by staff, with the visit still showing how it stood at sign-in.',
        es: 'Un certificado tardío agregado por el personal, con la visita mostrando cómo estaba al registrarse.',
      },
      {
        en: 'Contractor rules signed in English or Spanish, with the exact words kept.',
        es: 'Reglas para contratistas firmadas en inglés o en español, con las palabras exactas guardadas.',
      },
      {
        en: 'Each certificate in the audit PDF, with whether it was current on the day.',
        es: 'Cada certificado en el PDF de auditoría, indicando si estaba vigente ese día.',
      },
    ],
    faq: [
      {
        q: {
          en: 'What if a certificate has expired?',
          es: '¿Qué pasa si un certificado está vencido?',
        },
        a: {
          en: 'By default the contractor is let in and your staff see “Insurance expired” on the visit. A site can choose to stop sign-in instead: the contractor is told to see staff, and the refusal is recorded.',
          es: 'De forma predeterminada se deja pasar al contratista y su personal ve “Seguro vencido” en la visita. Un sitio puede elegir detener el registro: se le pide al contratista que vea al personal, y el rechazo queda registrado.',
        },
      },
      {
        q: {
          en: 'Do contractors upload it every visit?',
          es: '¿Los contratistas lo suben en cada visita?',
        },
        a: {
          en: 'No. The phone that uploaded a certificate is offered it again with one tap while it is current. When it has expired, they are asked for the new one. A shared tablet never keeps it.',
          es: 'No. Al teléfono que subió un certificado se le vuelve a ofrecer con un toque mientras esté vigente. Cuando vence, se le pide el nuevo. Una tableta compartida nunca lo guarda.',
        },
      },
      {
        q: {
          en: 'Does it read the date off the certificate?',
          es: '¿Lee la fecha del certificado?',
        },
        a: {
          en: 'Yes, when it can read it clearly. Entrisa reads the certificate and fills in the expiration date, and the contractor checks it before it is saved. When it cannot read the date clearly, the contractor types it. Your staff can open the file and what was read from the visit.',
          // es: needs a native read
          es: 'Sí, cuando puede leerla con claridad. Entrisa lee el certificado y completa la fecha de vencimiento, y el contratista la revisa antes de guardarla. Cuando no puede leer la fecha con claridad, el contratista la escribe. Su personal puede abrir el archivo y lo leído desde la visita.',
        },
      },
    ],
  },

  // es: needs a native read
  {
    path: '/warehouse-driver-check-in',
    name: { en: 'Warehouse driver check-in', es: 'Registro de conductores en almacenes' },
    title: {
      en: `Warehouse Visitor & Truck Driver Check-In | ${P}`,
      es: `Registro de visitantes y conductores en almacenes | ${P}`,
    },
    description: {
      en: 'Drivers and visitors check in at the dock on their own phone: pickup or delivery, PO/BOL or load number, dock rules signed, live on-site list.',
      es: 'Conductores y visitantes se registran en el andén en su propio teléfono: recoger o entregar, número de orden, BOL o carga, reglas firmadas, lista en vivo.',
    },
    h1: {
      en: 'Truck driver and visitor check-in for warehouses',
      es: 'Registro de conductores y visitantes para almacenes',
    },
    lead: {
      en: 'Drivers and visitors check in at your dock on their own phone: pickup or delivery, the PO, BOL or load number, and your dock rules signed. You see who is on site from any staff phone, with no kiosk to buy.',
      es: 'Conductores y visitantes se registran en su andén en su propio teléfono: recoger o entregar, el número de orden de compra, conocimiento de embarque o carga, y sus reglas del andén firmadas. Usted ve quién está en el sitio desde cualquier teléfono del personal, sin comprar un quiosco.',
    },
    steps: [
      {
        en: '<strong>They scan the poster</strong> at the driver window or the dock door, and choose Driver on the first screen, “What brings you here?”.',
        es: '<strong>Escanean el cartel</strong> en la ventanilla de conductores o la puerta del andén, y eligen Conductor en la primera pantalla, “¿Qué le trae por aquí?”.',
      },
      {
        en: '<strong>They answer the driver questions:</strong> picking up, delivering or both; the PO, BOL or load number; and the trailer number.',
        es: '<strong>Responden las preguntas para conductores:</strong> recoger, entregar o ambos; el número de orden de compra, conocimiento de embarque o carga; y el número de remolque.',
      },
      {
        en: '<strong>They sign your driver rules</strong> for the yard and the dock, in English or Spanish.',
        es: '<strong>Firman sus reglas para conductores</strong> del patio y del andén, en inglés o en español.',
      },
      {
        en: '<strong>You see them</strong> in <strong>On site now</strong>, with their answers. They sign out from their <strong>Visitor pass</strong>, and a visit nobody signs out of closes by itself after 12 hours.',
        es: '<strong>Usted los ve</strong> en <strong>En el sitio ahora</strong>, con sus respuestas. Cierran su visita desde su <strong>pase de visitante</strong>, y una visita que nadie cierra se cierra sola después de 12 horas.',
      },
    ],
    figure: {
      file: '/guides/quickstart-on-site.png',
      width: 870,
      height: 734,
      alt: {
        en: 'The On site now list with four people signed in, each with their visitor type, company, host and arrival time.',
        es: 'La lista En el sitio ahora con cuatro personas registradas, cada una con su tipo de visitante, empresa, anfitrión y hora de llegada.',
      },
      caption: {
        en: 'Sample data: On site now, everyone signed in right now.',
        es: 'Datos de ejemplo: En el sitio ahora, todas las personas registradas en este momento.',
      },
    },
    get: [
      {
        en: 'Driver check-in with the pack’s own questions: pickup or delivery, PO, BOL or load number, trailer number.',
        es: 'Registro de conductores con las preguntas del paquete: recoger o entregar, número de orden, BOL o carga, número de remolque.',
      },
      {
        en: 'Dock and yard rules signed in English or Spanish, with the exact words kept.',
        es: 'Reglas del andén y del patio firmadas en inglés o en español, con las palabras exactas guardadas.',
      },
      {
        en: 'Visitors and contractors on the same poster, each with their own questions and rules.',
        es: 'Visitantes y contratistas en el mismo cartel, cada uno con sus propias preguntas y reglas.',
      },
      {
        en: 'A live <strong>On site now</strong> list, printable for an evacuation, and a roll call.',
        es: 'Una lista en vivo de <strong>En el sitio ahora</strong>, que se puede imprimir para una evacuación, y un pase de lista.',
      },
      {
        en: 'Visits closed automatically after 12 hours, so the list stays true.',
        es: 'Visitas cerradas automáticamente después de 12 horas, para que la lista sea correcta.',
      },
      {
        en: 'A searchable visit log, and an audit PDF and spreadsheet for any range up to a year.',
        es: 'Un registro de visitas con búsqueda, y un PDF de auditoría y una hoja de cálculo para cualquier periodo de hasta un año.',
      },
    ],
    faq: [
      {
        q: {
          en: 'Do drivers need to install an app?',
          es: '¿Los conductores tienen que instalar una app?',
        },
        a: {
          en: 'No. They point their phone’s camera at the poster and sign in on a web page.',
          es: 'No. Apuntan la cámara de su teléfono al cartel y se registran en una página web.',
        },
      },
      {
        q: {
          en: 'What if a driver forgets to sign out?',
          es: '¿Qué pasa si un conductor olvida cerrar su visita?',
        },
        a: {
          en: 'Staff can sign them out from <strong>On site now</strong>. If nobody does, the visit closes by itself after 12 hours, and the record does not show that as a departure time.',
          es: 'El personal puede cerrar su visita desde <strong>En el sitio ahora</strong>. Si nadie lo hace, la visita se cierra sola después de 12 horas, y el registro no lo muestra como hora de salida.',
        },
      },
      {
        q: { en: 'Is it in Spanish?', es: '¿Está en español?' },
        a: {
          en: 'Yes. The driver picks English or Spanish, and the questions, the rules and the poster are in both.',
          es: 'Sí. El conductor elige inglés o español, y las preguntas, las reglas y el cartel están en los dos.',
        },
      },
    ],
  },

  // es: needs a native read
  {
    path: '/digital-visitor-log',
    name: { en: 'Digital visitor log', es: 'Registro digital de visitantes' },
    title: {
      en: `Digital Visitor Log to Replace the Paper Book | ${P}`,
      es: `Registro digital de visitantes en lugar del libro | ${P}`,
    },
    description: {
      en: "Replace the paper visitor book with a QR sign-in on visitors' phones. Readable, searchable records, signed rules and a one-click audit PDF.",
      es: 'Cambie el libro de visitantes de papel por un registro con código QR en el teléfono del visitante. Registros legibles y con búsqueda, reglas firmadas y un PDF de auditoría.',
    },
    h1: {
      en: 'Replace the paper visitor log with a sign-in on their phone',
      es: 'Cambie el libro de visitantes de papel por un registro en su teléfono',
    },
    lead: {
      en: 'Visitors scan a QR poster and sign in on their own phone instead of writing in a book at the door. You get readable, searchable records, your rules signed with the exact words kept, and an audit PDF in one click.',
      es: 'Los visitantes escanean un cartel con código QR y se registran en su propio teléfono en vez de escribir en un libro en la puerta. Usted obtiene registros legibles y con búsqueda, sus reglas firmadas con las palabras exactas guardadas, y un PDF de auditoría con un clic.',
    },
    steps: [
      {
        en: '<strong>Put up the poster</strong> where the book used to be. You print it from <strong>QR code</strong> → <strong>Print poster</strong>, in English and Spanish.',
        es: '<strong>Ponga el cartel</strong> donde estaba el libro. Lo imprime desde <strong>Código QR</strong> → <strong>Imprimir cartel</strong>, en inglés y en español.',
      },
      {
        en: '<strong>They type their details</strong> on their phone: name, an email or phone number, company, and who they are there to see.',
        es: '<strong>Escriben sus datos</strong> en su teléfono: nombre, un correo o número de teléfono, empresa, y a quién vienen a ver.',
      },
      {
        en: '<strong>They answer your questions and sign your rules</strong>, and finish on a <strong>Visitor pass</strong> they use to sign out.',
        es: '<strong>Responden sus preguntas y firman sus reglas</strong>, y terminan en un <strong>pase de visitante</strong> con el que cierran su visita.',
      },
      {
        en: '<strong>You find any visit</strong> in <strong>Visit log</strong> by name, email, company or date, and download the PDF from <strong>Records for an auditor</strong>.',
        es: '<strong>Encuentra cualquier visita</strong> en <strong>Registro de visitas</strong> por nombre, correo, empresa o fecha, y descarga el PDF desde <strong>Registros para un auditor</strong>.',
      },
    ],
    figure: {
      file: '/guides/quickstart-poster.png',
      width: 840,
      height: 935,
      alt: {
        en: 'The entrance poster: “Sign in here” and “Regístrese aquí” above a large QR code.',
        es: 'El cartel de la entrada: “Sign in here” y “Regístrese aquí” sobre un código QR grande.',
      },
      caption: {
        en: 'Sample data: the entrance poster, in English and Spanish.',
        es: 'Datos de ejemplo: el cartel de la entrada, en inglés y en español.',
      },
    },
    get: [
      {
        en: 'Typed records anyone can read, kept for 1 to 7 years as you choose.',
        es: 'Registros escritos a máquina que cualquiera puede leer, guardados de 1 a 7 años como usted elija.',
      },
      {
        en: 'A <strong>Visit log</strong> you can search by name, email or company, and filter by date.',
        es: 'Un <strong>registro de visitas</strong> en el que puede buscar por nombre, correo o empresa, y filtrar por fecha.',
      },
      {
        en: 'A live <strong>On site now</strong> list, printable for an evacuation.',
        es: 'Una lista en vivo de <strong>En el sitio ahora</strong>, que se puede imprimir para una evacuación.',
      },
      {
        en: 'Your rules signed by drawing or typing a name, with the exact words and language kept.',
        es: 'Sus reglas firmadas dibujando o escribiendo un nombre, con las palabras exactas y el idioma guardados.',
      },
      {
        en: 'An audit PDF and a spreadsheet for any range up to a year, one click each.',
        es: 'Un PDF de auditoría y una hoja de cálculo para cualquier periodo de hasta un año, con un clic cada uno.',
      },
    ],
    faq: [
      {
        q: {
          en: 'What about visitors without a smartphone?',
          es: '¿Y los visitantes sin teléfono inteligente?',
        },
        a: {
          en: 'Set up a tablet at the door from <strong>QR code</strong> → <strong>Tablet at the door</strong>; it resets after every visitor.',
          es: 'Ponga una tableta en la puerta desde <strong>Código QR</strong> → <strong>Tableta en la puerta</strong>; se reinicia después de cada visitante.',
        },
      },
      {
        q: {
          en: 'Can other visitors see who signed in?',
          es: '¿Los otros visitantes pueden ver quién se registró?',
        },
        a: {
          en: 'No. Each visitor sees their own sign-in and no one else’s. The list is for your staff.',
          es: 'No. Cada visitante ve solo su propio registro. Solo su personal ve la lista.',
        },
      },
      {
        q: { en: 'Is it in Spanish?', es: '¿Está en español?' },
        a: {
          en: 'Yes. The poster and every screen a visitor sees are in English and Spanish.',
          es: 'Sí. El cartel y todas las pantallas que ve un visitante están en inglés y en español.',
        },
      },
    ],
  },

  // Buyer questions (decision 0107): the H1 is the question in the buyer's own
  // words, and the lead answers it in two sentences, naming Entrisa and the
  // price.
  // es: needs a native read
  {
    path: '/contractor-coi-tracking',
    name: {
      en: 'Contractor COI tracking',
      es: 'Control de certificados de seguro de contratistas',
    },
    title: {
      en: `Contractor COI Tracking for Small Plants | ${P}`,
      es: `Control de certificados de seguro de contratistas | ${P}`,
    },
    description: {
      en: 'Keep track of contractor certificates of insurance at a small plant: uploaded on the contractor’s phone, flagged when expired, with reminder emails.',
      es: 'Lleve el control de los certificados de seguro de los contratistas en una planta pequeña: subidos desde su teléfono, señalados al vencer, con correos de aviso.',
    },
    h1: {
      en: 'How do I keep track of contractor certificates of insurance at a small plant?',
      es: '¿Cómo llevo el control de los certificados de seguro de los contratistas en una planta pequeña?',
    },
    lead: {
      en: `With ${P}, each contractor adds their certificate of insurance on their own phone when they sign in, and an expired or missing one is flagged for your staff, or stops sign-in if your site chooses. It is ${MONTHLY} a month per location, and owners and admins get an email ${REMIND} days before a certificate expires.`,
      es: `Con ${P}, cada contratista agrega su certificado de seguro en su propio teléfono al registrarse, y uno vencido o faltante se señala a su personal, o detiene el registro si su sitio lo elige. Cuesta ${MONTHLY} USD al mes por ubicación, y los propietarios y administradores reciben un correo ${REMIND} días antes de que venza un certificado.`,
    },
    steps: [
      {
        en: '<strong>They add the certificate at sign-in.</strong> A contractor scans your poster, chooses Contractor, then adds a photo or a PDF of the certificate on their own phone. Entrisa reads the certificate and fills in the expiration date when it can read it clearly, and the contractor checks it before it is saved; when it cannot, the contractor types it. On their next visit from the same phone, it is offered again with one tap while it is current.',
        // es: needs a native read
        es: '<strong>Agregan el certificado al registrarse.</strong> Un contratista escanea su cartel, elige Contratista y luego agrega una foto o un PDF del certificado en su propio teléfono. Entrisa lee el certificado y completa la fecha de vencimiento cuando puede leerla con claridad, y el contratista la revisa antes de guardarla; cuando no puede, el contratista la escribe. En su siguiente visita desde el mismo teléfono, se le vuelve a ofrecer con un toque mientras esté vigente.',
      },
      {
        en: '<strong>Expired or missing certificates are flagged.</strong> The contractor appears in <strong>On site now</strong> marked “Insurance expired” or “No insurance on file”. If your site chooses, an expired or missing certificate stops sign-in instead, and the refusal is recorded.',
        es: '<strong>Los certificados vencidos o faltantes se señalan.</strong> El contratista aparece en <strong>En el sitio ahora</strong> marcado “Seguro vencido” o “Sin seguro en archivo”. Si su sitio lo elige, un certificado vencido o faltante detiene el registro, y el rechazo queda registrado.',
      },
      {
        en: `<strong>Reminders go out before it expires.</strong> Owners and admins get an email ${REMIND} days before a certificate expires. A contractor who gave an email address gets their own reminder, with a link to upload the new certificate and a link to stop those reminders.`,
        es: `<strong>Los avisos salen antes de que venza.</strong> Los propietarios y administradores reciben un correo ${REMIND} días antes de que venza un certificado. Un contratista que dio su correo recibe su propio aviso, con un enlace para subir el certificado nuevo y un enlace para dejar de recibir esos avisos.`,
      },
      {
        en: '<strong>The record is ready for an audit.</strong> Open <strong>Visit log</strong> → <strong>Records for an auditor</strong> and download one PDF: each certificate is in it, with whether it was current on the day of the visit.',
        es: '<strong>El registro está listo para una auditoría.</strong> Abra <strong>Registro de visitas</strong> → <strong>Registros para un auditor</strong> y descargue un PDF: cada certificado está en él, indicando si estaba vigente el día de la visita.',
      },
    ],
    after: [
      {
        en: 'For the rest of contractor sign-in, with your questions and contractor rules, see <a href="/contractor-sign-in">contractor sign-in</a>.',
        es: 'Para el resto del registro de contratistas, con sus preguntas y reglas para contratistas, vea <a href="/contractor-sign-in">registro de contratistas</a>.',
      },
    ],
    figure: {
      file: '/guides/quickstart-on-site.png',
      width: 870,
      height: 734,
      alt: {
        en: 'The On site now list with four people signed in, each with their visitor type, company, host and arrival time.',
        es: 'La lista En el sitio ahora con cuatro personas registradas, cada una con su tipo de visitante, empresa, anfitrión y hora de llegada.',
      },
      caption: {
        en: 'Sample data: On site now, everyone signed in right now.',
        es: 'Datos de ejemplo: En el sitio ahora, todas las personas registradas en este momento.',
      },
    },
    get: [
      {
        en: 'The certificate collected on the contractor’s phone, as a photo or a PDF, with its expiration date: filled in by Entrisa when it can read it clearly and checked by the contractor, or typed by the contractor when it cannot.',
        // es: needs a native read
        es: 'El certificado recibido en el teléfono del contratista, como foto o PDF, con su fecha de vencimiento: completada por Entrisa cuando puede leerla con claridad y revisada por el contratista, o escrita por el contratista cuando no puede.',
      },
      {
        en: 'One tap to reuse it on the next visit while it is current.',
        es: 'Un toque para reutilizarlo en la siguiente visita mientras esté vigente.',
      },
      {
        en: 'Expired or missing certificates flagged for staff, or sign-in stopped, as your site chooses.',
        es: 'Certificados vencidos o faltantes señalados al personal, o el registro detenido, como su sitio elija.',
      },
      {
        en: `An email to owners and admins ${REMIND} days before a certificate expires.`,
        es: `Un correo a los propietarios y administradores ${REMIND} días antes de que venza un certificado.`,
      },
      {
        en: 'A reminder to the contractor with an upload link, on unless you turn it off in <strong>Setup</strong> → <strong>Emails</strong>.',
        es: 'Un aviso al contratista con un enlace para subirlo, activado a menos que lo apague en <strong>Configuración</strong> → <strong>Correos</strong>.',
      },
      {
        en: 'A late certificate added by staff with <strong>Add file</strong>, with the visit still showing how it stood at sign-in.',
        es: 'Un certificado tardío agregado por el personal con <strong>Agregar archivo</strong>, con la visita mostrando cómo estaba al registrarse.',
      },
      {
        en: 'Each certificate in the audit PDF, with whether it was current on the day.',
        es: 'Cada certificado en el PDF de auditoría, indicando si estaba vigente ese día.',
      },
    ],
    faq: [
      {
        q: {
          en: 'What if a certificate has expired?',
          es: '¿Qué pasa si un certificado está vencido?',
        },
        a: {
          en: 'By default the contractor is let in and your staff see “Insurance expired” on the visit. A site can choose to stop sign-in instead: the contractor is told to see staff, and the refusal is recorded.',
          es: 'De forma predeterminada se deja pasar al contratista y su personal ve “Seguro vencido” en la visita. Un sitio puede elegir detener el registro: se le pide al contratista que vea al personal, y el rechazo queda registrado.',
        },
      },
      {
        q: {
          en: 'Who gets the reminder emails?',
          es: '¿Quién recibe los correos de aviso?',
        },
        a: {
          en: `Owners and admins get one email listing the certificates that expire within ${REMIND} days. A contractor who gave an email address also gets their own, with a link to upload the new certificate, unless your site turns these off; each one has a link to stop them.`,
          es: `Los propietarios y administradores reciben un correo con los certificados que vencen en ${REMIND} días o menos. Un contratista que dio su correo también recibe el suyo, con un enlace para subir el certificado nuevo, a menos que su sitio los apague; cada uno tiene un enlace para dejar de recibirlos.`,
        },
      },
      {
        q: {
          en: 'Does it read the date off the certificate?',
          es: '¿Lee la fecha del certificado?',
        },
        a: {
          en: 'Yes, when it can read it clearly. Entrisa reads the certificate and fills in the expiration date, and the contractor checks it before it is saved. When it cannot read the date clearly, the contractor types it. Your staff can open the file and what was read from the visit.',
          // es: needs a native read
          es: 'Sí, cuando puede leerla con claridad. Entrisa lee el certificado y completa la fecha de vencimiento, y el contratista la revisa antes de guardarla. Cuando no puede leer la fecha con claridad, el contratista la escribe. Su personal puede abrir el archivo y lo leído desde la visita.',
        },
      },
      {
        q: {
          en: 'What does an auditor see?',
          es: '¿Qué ve un auditor?',
        },
        a: {
          en: 'The audit PDF shows each visit’s certificate and whether it was current on the day. You download it from <strong>Visit log</strong> → <strong>Records for an auditor</strong> for any range up to a year.',
          es: 'El PDF de auditoría muestra el certificado de cada visita y si estaba vigente ese día. Se descarga desde <strong>Registro de visitas</strong> → <strong>Registros para un auditor</strong> para cualquier periodo de hasta un año.',
        },
      },
    ],
  },

  // es: needs a native read
  {
    path: '/emergency-roll-call',
    name: {
      en: 'Emergency roll call',
      es: 'Pase de lista de emergencia',
    },
    title: {
      en: `Emergency Roll Call for Visitors & Contractors | ${P}`,
      es: `Pase de lista de emergencia para visitantes y contratistas | ${P}`,
    },
    description: {
      en: 'Know which visitors and contractors are on site in an evacuation: a live list you can print, and a roll call from any staff phone, even offline.',
      es: 'Sepa qué visitantes y contratistas están en el sitio en una evacuación: una lista en vivo que puede imprimir y un pase de lista desde cualquier teléfono del personal, aun sin conexión.',
    },
    h1: {
      en: 'How can I know which visitors and contractors are on site during an evacuation?',
      es: '¿Cómo sé qué visitantes y contratistas están en el sitio durante una evacuación?',
    },
    lead: {
      en: `With ${P}, everyone who signs in is on a live <strong>On site now</strong> list, and in an alarm anyone on your team can start a roll call on their phone and mark each person accounted for. It is ${MONTHLY} a month per location, and the roll call works even offline.`,
      es: `Con ${P}, cada persona que se registra aparece en una lista en vivo, <strong>En el sitio ahora</strong>, y en una alarma cualquier persona de su equipo puede iniciar un pase de lista en su teléfono y marcar a cada persona como localizada. Cuesta ${MONTHLY} USD al mes por ubicación, y el pase de lista funciona aun sin conexión.`,
    },
    steps: [
      {
        en: '<strong>Everyone signs in at the entrance.</strong> Visitors, contractors and drivers scan your poster and sign in on their own phone, and appear in <strong>On site now</strong> while they are signed in.',
        es: '<strong>Todos se registran en la entrada.</strong> Visitantes, contratistas y conductores escanean su cartel y se registran en su propio teléfono, y aparecen en <strong>En el sitio ahora</strong> mientras están registrados.',
      },
      {
        en: '<strong>See who is on site, or print it.</strong> Open <strong>On site now</strong> from any staff phone, and tap <strong>Print list</strong> to have it on paper for an evacuation.',
        es: '<strong>Vea quién está en el sitio, o imprímalo.</strong> Abra <strong>En el sitio ahora</strong> desde cualquier teléfono del personal, y toque <strong>Imprimir lista</strong> para tenerla en papel para una evacuación.',
      },
      {
        en: '<strong>Start a roll call.</strong> In an alarm, anyone on your team taps <strong>Roll call</strong> and marks each person accounted for as they are found. The roll call is shared across staff phones, and the people not yet accounted for are listed first.',
        es: '<strong>Inicie un pase de lista.</strong> En una alarma, cualquier persona de su equipo toca <strong>Pase de lista</strong> y marca a cada persona como localizada al encontrarla. El pase de lista se comparte entre los teléfonos del personal, y las personas aún no localizadas aparecen primero.',
      },
      {
        en: '<strong>Offline? It still works.</strong> The phone keeps the last <strong>On site now</strong> list it loaded. A roll call started offline works from that list, and the phone sends it when it is back online.',
        es: '<strong>¿Sin conexión? Sigue funcionando.</strong> El teléfono guarda la última lista de <strong>En el sitio ahora</strong> que cargó. Un pase de lista iniciado sin conexión funciona con esa lista, y el teléfono lo envía cuando vuelve a tener conexión.',
      },
    ],
    after: [
      {
        en: `Each roll call is kept with your site’s records, as a drill record, and is in the audit PDF. ${P} shows who signed in and who has been marked accounted for; your emergency plan decides the rest.`,
        es: `Cada pase de lista se guarda con los registros de su sitio, como registro del simulacro, y aparece en el PDF de auditoría. ${P} muestra quién se registró y a quién se marcó como localizado; su plan de emergencia decide el resto.`,
      },
      {
        en: 'For sign-in at a manufacturing plant, with safety rules and contractors, see <a href="/visitor-management-for-manufacturing">manufacturing visitor sign-in</a>.',
        es: 'Para el registro en una planta de manufactura, con reglas de seguridad y contratistas, vea <a href="/visitor-management-for-manufacturing">registro de visitantes para manufactura</a>.',
      },
    ],
    figure: {
      file: '/guides/quickstart-roll-call.png',
      width: 970,
      height: 754,
      alt: {
        en: 'An evacuation roll call: 2 of 4 accounted for, with the two still missing listed first.',
        es: 'Un pase de lista de evacuación: 2 de 4 localizados, con los dos que faltan primero.',
      },
      caption: {
        en: 'Sample data: an evacuation roll call, tapping each person when found.',
        es: 'Datos de ejemplo: un pase de lista de evacuación, tocando a cada persona al encontrarla.',
      },
    },
    get: [
      {
        en: 'A live <strong>On site now</strong> list of visitors, contractors and drivers, from any staff phone.',
        es: 'Una lista en vivo de <strong>En el sitio ahora</strong> con visitantes, contratistas y conductores, desde cualquier teléfono del personal.',
      },
      {
        en: 'The same list on paper, with <strong>Print list</strong>.',
        es: 'La misma lista en papel, con <strong>Imprimir lista</strong>.',
      },
      {
        en: 'A roll call started from any staff phone and shared across them, one tap per person.',
        es: 'Un pase de lista iniciado desde cualquier teléfono del personal y compartido entre ellos, un toque por persona.',
      },
      {
        en: 'A roll call that starts and runs offline, from the list saved on the phone, and syncs when the phone is back online.',
        es: 'Un pase de lista que se inicia y funciona sin conexión, con la lista guardada en el teléfono, y se sincroniza cuando el teléfono vuelve a tener conexión.',
      },
      {
        en: 'Each roll call kept as a drill record, with your site’s records and in the audit PDF.',
        es: 'Cada pase de lista guardado como registro del simulacro, con los registros de su sitio y en el PDF de auditoría.',
      },
    ],
    faq: [
      {
        q: {
          en: 'What if the phone is offline outside?',
          es: '¿Qué pasa si el teléfono no tiene conexión afuera?',
        },
        a: {
          en: 'The roll call still starts, from the <strong>On site now</strong> list saved on that phone, and the screen says when that list was saved. People who signed in on other phones since then may be missing from it. Taps are sent when the phone is back online.',
          es: 'El pase de lista se inicia de todos modos, con la lista de <strong>En el sitio ahora</strong> guardada en ese teléfono, y la pantalla dice cuándo se guardó. Puede que falten personas que se registraron en otros teléfonos desde entonces. Los toques se envían cuando el teléfono vuelve a tener conexión.',
        },
      },
      {
        q: {
          en: 'Can more than one person take the roll call?',
          es: '¿Puede tomar el pase de lista más de una persona?',
        },
        a: {
          en: 'Yes. The roll call is shared across staff phones, so each person marked accounted for on one phone shows on the others.',
          es: 'Sí. El pase de lista se comparte entre los teléfonos del personal, así que cada persona marcada como localizada en un teléfono aparece en los demás.',
        },
      },
      {
        q: {
          en: 'Are roll calls kept?',
          es: '¿Se guardan los pases de lista?',
        },
        a: {
          en: 'Yes. Each roll call is kept with your site’s records as a drill record, and the audit PDF lists each one in its range.',
          es: 'Sí. Cada pase de lista se guarda con los registros de su sitio como registro del simulacro, y el PDF de auditoría incluye cada uno de su periodo.',
        },
      },
      {
        q: {
          en: 'Does this replace our emergency plan?',
          es: '¿Esto reemplaza nuestro plan de emergencia?',
        },
        a: {
          en: `No. ${P} shows who signed in and who has been marked accounted for. Your emergency plan, and the people who run it, decide the rest.`,
          es: `No. ${P} muestra quién se registró y a quién se marcó como localizado. Su plan de emergencia, y las personas que lo llevan a cabo, deciden el resto.`,
        },
      },
    ],
  },

  // es: needs a native read
  {
    path: '/dock-scheduling',
    flag: 'scheduling',
    // name and the title are text, escaped where they are drawn; the h1 is HTML.
    name: { en: 'Appointment & delivery scheduling', es: 'Citas y entregas programadas' },
    title: {
      en: `Appointment & Delivery Scheduling for Warehouses | ${P}`,
      es: `Citas y entregas programadas para almacenes | ${P}`,
    },
    description: {
      en: `One booking link for clients and carriers: pick a delivery, pickup or visit and a time, get a check-in code. Included in ${P}'s flat price per location.`,
      es: `Un enlace de citas para clientes y transportistas: eligen una entrega, una recolección o una visita y una hora, y reciben un código. Incluido en el precio fijo de ${P} por ubicación.`,
    },
    h1: {
      en: 'Appointment &amp; delivery scheduling for small warehouses',
      es: 'Citas y entregas programadas para almacenes pequeños',
    },
    lead: {
      en: `Send clients and carriers one booking link: they pick a delivery, pickup or visit and a time, and get a check-in code for the dock or entrance. It is included in ${P}’s price per location, for sites that don’t need a scheduling platform.`,
      es: `Envíe a clientes y transportistas un solo enlace: eligen una entrega, una recolección o una visita y una hora, y reciben un código para el andén o la entrada. Está incluido en el precio de ${P} por ubicación, para sitios que no necesitan una plataforma de citas.`,
    },
    steps: [
      {
        en: '<strong>They pick what it is:</strong> a delivery, a pickup or a visit. No account is needed.',
        es: '<strong>Eligen qué es:</strong> una entrega, una recolección o una visita. No se necesita cuenta.',
      },
      {
        en: `<strong>They pick a time</strong> from the next ${String(HORIZON_DAYS)} days, on a ${String(STEP_MINUTES)}-minute grid within your open hours, when a dock door is free.`,
        es: `<strong>Eligen una hora</strong> de los próximos ${String(HORIZON_DAYS)} días, en intervalos de ${String(STEP_MINUTES)} minutos dentro de su horario, cuando hay una puerta del andén libre.`,
      },
      {
        en: '<strong>They give a name, company and email</strong>, and a PO or reference if they have one. The confirmation shows a six-character code and the check-in QR code, and the same is emailed.',
        es: '<strong>Dan un nombre, empresa y correo</strong>, y una orden de compra o referencia si la tienen. La confirmación muestra un código de seis caracteres y el código QR de registro, y lo mismo se envía por correo.',
      },
      {
        en: '<strong>At the dock or entrance, they check in as usual</strong> and type the code, and the visit is linked to the booking. Staff see the day in <strong>Schedule</strong>.',
        es: '<strong>En el andén o en la entrada, se registran como siempre</strong> y escriben el código, y la visita queda vinculada a la cita. El personal ve el día en <strong>Agenda</strong>.',
      },
    ],
    after: [
      {
        en: '<strong>What it doesn’t do:</strong> there is no carrier portal network, no yard management and no integrations. It is one booking link for a site that does not need a scheduling platform. A driver without a booking can still check in; your staff decide at the dock or entrance.',
        // es: needs a native read ("Lo que no hace")
        es: '<strong>Lo que no hace:</strong> no hay red de portales para transportistas, ni control de patio, ni integraciones. Es un enlace de citas para un sitio que no necesita una plataforma de citas. Un conductor sin cita puede registrarse igual; su personal decide en el andén o en la entrada.',
      },
    ],
    figure: {
      // The video's own poster (apps/web/video): its name follows each new version.
      file: `/media/${HOW_IT_WORKS.poster}`,
      width: 1920,
      height: 1080,
      alt: {
        en: 'A phone showing a visitor pass for Sam Lee at Sample Foods, Plant 1, with a Sign out button.',
        es: 'Un teléfono con el pase de visitante de Sam Lee en Sample Foods, Planta 1, con un botón para cerrar la visita.',
      },
      caption: {
        en: 'Sample data: the pass on the phone after checking in.',
        es: 'Datos de ejemplo: el pase en el teléfono después de registrarse.',
      },
    },
    get: [
      {
        en: 'One booking link for deliveries, pickups and visits, with no account for the person booking.',
        es: 'Un enlace de citas para entregas, recolecciones y visitas, sin cuenta para quien programa la cita.',
      },
      {
        en: 'No double booking: each delivery or pickup holds a dock door for its whole length.',
        es: 'Sin citas dobles: cada entrega o recolección ocupa una puerta del andén por toda su duración.',
      },
      {
        en: 'A six-character code and a check-in QR code, on screen and by email.',
        es: 'Un código de seis caracteres y un código QR de registro, en pantalla y por correo.',
      },
      {
        en: 'A link the booker can forward to the carrier to add the driver, trailer number and bills of lading.',
        es: 'Un enlace que quien reserva puede reenviar al transportista para agregar al conductor, el número de remolque y los conocimientos de embarque.',
      },
      {
        en: 'Approval of each booking before it is confirmed, if you want it.',
        es: 'Aprobación de cada cita antes de confirmarla, si la quiere.',
      },
      {
        en: `Included in the price per location, with the rest of ${P}.`,
        es: `Incluido en el precio por ubicación, con el resto de ${P}.`,
      },
    ],
    faq: [
      {
        q: {
          en: 'Does a driver need a booking to get in?',
          es: '¿Un conductor necesita cita para entrar?',
        },
        a: {
          en: 'No. Check-in never requires a booking. A booking just makes it shorter and tells your staff who is coming.',
          es: 'No. El registro nunca requiere cita. Una cita solo lo hace más corto y le dice a su personal quién viene.',
        },
      },
      {
        q: {
          en: 'Can a carrier move or cancel a booking?',
          es: '¿Un transportista puede cambiar o cancelar una cita?',
        },
        a: {
          en: 'Yes, from the link in their confirmation email. The link forwarded to a driver cannot.',
          es: 'Sí, desde el enlace de su correo de confirmación. El enlace reenviado a un conductor no puede.',
        },
      },
      {
        q: { en: 'Does it connect to our TMS or WMS?', es: '¿Se conecta con nuestro TMS o WMS?' },
        a: {
          en: 'No. There are no integrations. If you need them, you need a scheduling platform; this is for sites that don’t.',
          es: 'No. No hay integraciones. Si las necesita, necesita una plataforma de citas; esto es para sitios que no.',
        },
      },
    ],
  },
];

/** A page's slug: its path without the leading "/". It tags the sign-up link. */
export const slugOf = (s: Pick<Solution, 'path'>) => s.path.slice(1);

/** The pages served with these switches on. */
export const solutionsFor = (flags: { scheduling: boolean }) =>
  SOLUTIONS.filter((s) => s.flag === undefined || flags[s.flag]);

/** The plain text of a line of HTML: what the FAQ data says. */
export const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'");

/** The free sign-in sheet a page may link, if the site has one (PR C). */
const SHEET_PATHS = ['/contractor-sign-in-sheet', '/visitor-sign-in-sheet'];

const STYLE = `
.sol{max-width:calc(44rem + 64px)}
.sol .crumbs ol{list-style:none;display:flex;flex-wrap:wrap;gap:4px 8px;margin:0 0 16px;padding:0;font-size:.95rem;color:var(--muted)}
.sol .crumbs li+li::before{content:'/';margin-right:8px}
.sol .crumbs a{display:inline-flex;align-items:center;min-height:24px}
.sol .lead{font-size:1.15rem;color:var(--muted)}
.sol ol.gate{padding-left:1.5em}
.sol ol.gate>li{margin:0 0 1rem;padding-left:.25rem}
.sol figure{margin:1.75rem 0}
.sol figure img{display:block;max-width:100%;height:auto;border:1px solid var(--line);border-radius:12px;background:#fff}
.sol figure.tall img{max-width:min(100%,440px)}
.sol figcaption{color:var(--muted);font-size:.95rem;margin-top:.5rem}
.sol .watch{display:inline-flex;align-items:center;min-height:44px;font-weight:600}
.sol ul.get>li{margin:0 0 .5rem}
.sol .price{background:#fff;border:1px solid var(--line);border-radius:18px;padding:20px 24px}
.sol .price p{margin:0 0 .5rem}
.sol .price p:last-child{margin:0}
.sol .price a{display:inline-flex;align-items:center;min-height:24px}
.sol table{margin:1rem 0 1.5rem}
.sol th[scope=row]{width:30%}
.sol caption{text-align:left;font-weight:700;font-size:1.1rem;padding:0 0 .5rem}
details.faq{border-top:1px solid var(--line)}
details.faq:last-of-type{border-bottom:1px solid var(--line)}
details.faq summary{cursor:pointer;font:600 18px/1.3 var(--sans);min-height:60px;display:flex;align-items:center;justify-content:space-between;gap:20px;list-style:none;padding:12px 0}
details.faq summary::-webkit-details-marker{display:none}
details.faq summary::after{content:'+';flex:none;width:36px;height:36px;border-radius:50%;background:#fff;box-shadow:0 0 0 1px var(--line) inset;display:grid;place-items:center;font:500 22px/1 var(--sans);color:var(--teal-700)}
details.faq[open] summary::after{content:'\\2212';background:var(--teal);color:#fff;box-shadow:none}
details.faq p{margin:0 0 20px;color:var(--muted)}
.sol .actions{display:flex;flex-wrap:wrap;gap:12px;margin:2.5rem 0 0}
.sol .cta.ghost{background:#fff;color:var(--teal-700);box-shadow:0 0 0 2px var(--teal) inset}
.sol .cta.ghost:hover{background:var(--mint-100)}
@media (max-width:720px){details.faq summary{font-size:17px}}
`;

/** The paper-book comparison on /digital-visitor-log. */
// es: needs a native read
export const PAPER_TABLE = {
  caption: { en: 'Paper book vs ' + P, es: 'Libro de papel frente a ' + P },
  head: { en: 'Paper book', es: 'Libro de papel' },
  rows: [
    {
      row: { en: 'Legibility', es: 'Legibilidad' },
      paper: { en: 'Handwriting, sometimes unreadable.', es: 'Letra a mano, a veces ilegible.' },
      app: {
        en: 'Typed by the visitor on their phone.',
        es: 'Escrito por el visitante en su teléfono.',
      },
    },
    {
      row: { en: 'Who’s on site now', es: 'Quién está en el sitio ahora' },
      paper: {
        en: 'Count the lines with no time out.',
        es: 'Contar las líneas sin hora de salida.',
      },
      app: {
        en: 'The <strong>On site now</strong> list, printable for an evacuation.',
        es: 'La lista <strong>En el sitio ahora</strong>, que se puede imprimir para una evacuación.',
      },
    },
    {
      row: { en: 'Other visitors’ names', es: 'Nombres de otros visitantes' },
      paper: {
        en: 'On the open page, for every visitor to read.',
        es: 'En la página abierta, para que los lea cada visitante.',
      },
      app: {
        en: 'Each visitor sees their own and no one else’s. The list is for staff.',
        es: 'Cada visitante ve solo el suyo. Solo el personal ve la lista.',
      },
    },
    {
      row: { en: 'Finding a visit from last March', es: 'Encontrar una visita de marzo pasado' },
      paper: {
        en: 'Find the right book, then page through it.',
        es: 'Encontrar el libro correcto y hojearlo.',
      },
      app: {
        en: 'Search the <strong>Visit log</strong> by name, email or company, or filter by date.',
        es: 'Buscar en el <strong>registro de visitas</strong> por nombre, correo o empresa, o filtrar por fecha.',
      },
    },
    {
      row: {
        en: 'Signed rules, with the exact words',
        es: 'Reglas firmadas, con las palabras exactas',
      },
      paper: {
        en: 'A separate sheet, if any, and whatever version was on the clipboard.',
        es: 'Una hoja aparte, si la hay, y la versión que estaba en la tabla.',
      },
      app: {
        en: 'Each signature keeps the exact words and language signed.',
        es: 'Cada firma guarda las palabras exactas y el idioma firmados.',
      },
    },
  ],
} as const;

const paperTable = () => `<table>
<caption>${PAPER_TABLE.caption.en}</caption>
<thead><tr><td></td><th scope="col">${PAPER_TABLE.head.en}</th><th scope="col">${P}</th></tr></thead>
<tbody>
${PAPER_TABLE.rows.map((r) => `<tr><th scope="row">${r.row.en}</th><td>${r.paper.en}</td><td>${r.app.en}</td></tr>`).join('\n')}
</tbody>
</table>`;

/** A solution page's own structured data: the product and its questions,
 * from the same words the page shows. layout() adds the Organization, the
 * WebPage and the breadcrumb (decision 0054). */
export function solutionStructuredData(s: Solution): JsonLdNode[] {
  return [
    softwareApplication(),
    {
      '@type': 'FAQPage',
      mainEntity: s.faq.map(({ q, a }) => ({
        '@type': 'Question',
        name: textOf(q.en),
        acceptedAnswer: { '@type': 'Answer', text: textOf(a.en) },
      })),
    },
  ];
}

/** One solution page, in English (decision 0043). */
export function solutionPage(
  s: Solution,
  appUrl: string,
  options: { demo?: boolean; scheduling?: boolean } = {},
): string {
  const t = SOLUTION_TEXT;
  const signup = `${escapeHtml(appUrl)}/signup?from=${encodeURIComponent(slugOf(s))}`;
  const demo = options.demo === true;
  // The warehouse page offers the booking link only while scheduling is on.
  const dock =
    s.path === '/warehouse-driver-check-in' && options.scheduling === true
      ? `<p>${t.dockLink.en}</p>`
      : '';
  // The free sign-in sheet, once the site has one (PR C).
  const sheet = SHEET_PATHS.map(publicPage).find((p) => p !== undefined);
  const sheetLink =
    s.path === '/contractor-sign-in' && sheet
      ? `<p>${t.sheetLine.en.replace('{path}', escapeHtml(sheet.path)).replace('{name}', escapeHtml(sheet.title.toLowerCase()))}</p>`
      : '';
  const after = (s.after ?? []).map((p) => `<p>${p.en}</p>`).join('\n');
  const body = `<main class="doc sol">
<nav class="crumbs" aria-label="${t.breadcrumb.en}"><ol><li><a href="/">${t.home.en}</a></li><li aria-current="page">${escapeHtml(s.name.en)}</li></ol></nav>
<h1>${s.h1.en}</h1>
<p class="lead">${s.lead.en}</p>
<h2 id="gate">${t.gate.en}</h2>
<ol class="gate">
${s.steps.map((step) => `<li>${step.en}</li>`).join('\n')}
</ol>
${after}
${dock}
<figure${s.figure.height > s.figure.width ? ' class="tall"' : ''}>
<img src="${s.figure.file}" width="${String(s.figure.width)}" height="${String(s.figure.height)}" alt="${escapeHtml(s.figure.alt.en)}" loading="lazy">
<figcaption>${s.figure.caption.en}</figcaption>
</figure>
<p><a class="watch" href="/#how-h">${t.watch.en}</a></p>
${s.path === '/digital-visitor-log' ? paperTable() : ''}
<h2 id="get">${t.get.en}</h2>
<ul class="get">
${s.get.map((line) => `<li>${line.en}</li>`).join('\n')}
</ul>
${sheetLink}
<h2 id="price">${t.price.en}</h2>
<div class="price">
<p>${t.priceLine.en}</p>
<p>${t.trialLine.en}</p>
<p><a href="/#pricing">${t.pricing.en}</a></p>
</div>
<h2 id="questions">${t.questions.en}</h2>
<div>
${s.faq.map(({ q, a }) => `<details class="faq"><summary>${q.en}</summary><p>${a.en}</p></details>`).join('\n')}
</div>
<div class="actions"><a class="cta" href="${signup}">${t.start.en}</a>${demo ? `<a class="cta ghost" href="/try">${t.demo.en}</a>` : ''}</div>
</main>`;
  return layout(s.title.en, s.description.en, appUrl, body, STYLE, {
    path: s.path,
    jsonLd: solutionStructuredData(s),
    demo,
    scheduling: options.scheduling === true,
    signupFrom: slugOf(s),
  });
}
