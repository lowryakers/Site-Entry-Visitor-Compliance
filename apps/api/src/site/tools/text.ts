// Every string the free tools print or show (decision 0053), as an English and
// Spanish pair, the way INDUSTRY_TEXT does. The public site is English today
// (decision 0043): pages and files use `.en`. The Spanish waits for a Spanish
// site; a test keeps every pair whole.
//
// es: needs a native read (every `es` value in this file).
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';

type Pair = { en: string; es: string };

/** The free template note (decision 0053), on the pages and in the files. */
export const NOTE: Pair = {
  en: 'Template to adapt to your site. It is not legal advice, and using it does not by itself meet any standard. Review it against your own program and audit standard.',
  // es: needs a native read
  es: 'Plantilla para adaptar a su sitio. No es asesoría legal, y usarla no cumple por sí sola con ninguna norma. Revísela contra su propio programa y su norma de auditoría.',
};

/** Column headings of the three sign-in sheets, in print order. */
export const COLUMNS = {
  date: { en: 'Date', es: 'Fecha' },
  name: { en: 'Name', es: 'Nombre' },
  company: { en: 'Company', es: 'Empresa' },
  visiting: { en: 'Visiting', es: 'Visita a' },
  timeIn: { en: 'Time in', es: 'Hora de entrada' },
  signature: { en: 'Signature', es: 'Firma' },
  timeOut: { en: 'Time out', es: 'Hora de salida' },
  health: { en: 'Health questions answered (Y/N)', es: 'Preguntas de salud contestadas (S/N)' },
  staffInitials: { en: 'Initials of staff', es: 'Iniciales del personal' },
  workArea: { en: 'Work / area', es: 'Trabajo / área' },
  insuranceExpiry: {
    en: 'Insurance certificate expiry',
    es: 'Vencimiento del certificado de seguro',
  },
  rulesSigned: { en: 'Rules signed (Y/N)', es: 'Reglas firmadas (S/N)' },
} as const satisfies Record<string, Pair>;
// es: needs a native read (COLUMNS)

/** What the files print around the questions and tables. */
export const FILE_TEXT = {
  footer: {
    en: 'Free template from Entrisa. entrisa.com',
    es: 'Plantilla gratuita de Entrisa. entrisa.com',
  },
  visitorSheet: { en: 'Visitor sign-in sheet', es: 'Hoja de registro de visitantes' },
  foodSheet: {
    en: 'Food plant visitor sign-in sheet',
    es: 'Hoja de registro de visitantes para plantas de alimentos',
  },
  contractorSheet: { en: 'Contractor sign-in sheet', es: 'Hoja de registro de contratistas' },
  sheetInstruction: {
    en: 'Please print clearly. Sign in when you arrive, and write the time when you leave.',
    es: 'Escriba con letra clara. Regístrese al llegar y anote la hora cuando se vaya.',
  },
  siteLine: { en: 'Site:', es: 'Sitio:' },
  pageLine: { en: 'Sheet no.:', es: 'Hoja n.º:' },
  questionnaire: {
    en: 'Visitor health questionnaire',
    es: 'Cuestionario de salud para visitantes',
  },
  questionnaireIntro: {
    en: 'Answer each question before you enter. Check one box for each.',
    es: 'Conteste cada pregunta antes de entrar. Marque una casilla en cada una.',
  },
  yes: { en: 'Yes', es: 'Sí' },
  no: { en: 'No', es: 'No' },
  stopLine: {
    en: 'If you answer yes to any question, do not enter. Tell [contact].',
    es: 'Si contesta que sí a cualquier pregunta, no entre. Avise a [contacto].',
  },
  contact: { en: 'Contact (name and phone):', es: 'Contacto (nombre y teléfono):' },
  name: { en: 'Name', es: 'Nombre' },
  company: { en: 'Company', es: 'Empresa' },
  date: { en: 'Date', es: 'Fecha' },
  signature: { en: 'Signature', es: 'Firma' },
} as const satisfies Record<string, Pair>;
// es: needs a native read (FILE_TEXT)

const trial = String(TRIAL_DAYS);
const monthly = String(PRICES.monthly);

/** The pages: shared lines first, then one block per tool. */
export const TOOLS_TEXT = {
  // Every page ends with these (the brief: "Do this on their phone instead").
  phoneHeading: {
    en: 'Do this on their phone instead',
    es: 'Hágalo mejor en el teléfono del visitante',
  },
  phoneBody: {
    en: 'With Entrisa, visitors scan a QR code at your entrance and sign in on their own phone: they answer your questions, sign your agreements and get a pass. You see who is on site now, and every visit is kept for your records.',
    es: 'Con Entrisa, los visitantes escanean un código QR en su entrada y se registran en su propio teléfono: contestan sus preguntas, firman sus acuerdos y reciben un pase. Usted ve quién está en el sitio ahora, y cada visita se guarda en sus registros.',
  },
  phonePrice: {
    en: `${trial}-day free trial, then $${monthly} a month per location.`,
    es: `Prueba gratis de ${trial} días, después $${monthly} al mes por ubicación.`,
  },
  startTrial: { en: 'Start free trial', es: 'Comenzar la prueba gratis' },
  noEmail: {
    en: 'No account and no email needed. Nothing you do on this page is stored.',
    es: 'No necesita cuenta ni correo. Nada de lo que haga en esta página se guarda.',
  },
  sampleLabel: {
    en: 'Preview of the printed sheet. The page is blank; no real data.',
    es: 'Vista previa de la hoja impresa. La hoja está en blanco; sin datos reales.',
  },
  faqHeading: { en: 'Questions', es: 'Preguntas' },
  howHeading: { en: 'How to use it', es: 'Cómo usarla' },
  paperHeading: { en: 'What paper can’t do', es: 'Lo que el papel no puede hacer' },

  // /visitor-sign-in-sheet
  sheetH1: { en: 'Free visitor sign-in sheet', es: 'Hoja de registro de visitantes gratis' },
  sheetLead: {
    en: 'Three printable sign-in sheets for your front desk or gate: one for visitors, one for food plant visitors and one for contractors. Each is one page, US Letter, landscape, with 12 rows.',
    es: 'Tres hojas de registro para imprimir en su recepción o caseta: una para visitantes, una para visitantes de plantas de alimentos y una para contratistas. Cada una es de una página, tamaño carta, horizontal, con 12 renglones.',
  },
  sheetVisitorH2: { en: 'Visitor sign-in sheet', es: 'Hoja de registro de visitantes' },
  sheetVisitorBody: {
    en: 'Columns for the date, name, company, who they are visiting, time in, signature and time out.',
    es: 'Columnas para la fecha, nombre, empresa, a quién visita, hora de entrada, firma y hora de salida.',
  },
  sheetVisitorLink: {
    en: 'Download the visitor sign-in sheet (PDF, 1 page)',
    es: 'Descargar la hoja de registro de visitantes (PDF, 1 página)',
  },
  sheetVisitorAlt: {
    en: 'Preview of the visitor sign-in sheet: a blank table with the columns Date, Name, Company, Visiting, Time in, Signature and Time out.',
    es: 'Vista previa de la hoja de registro de visitantes: una tabla en blanco con las columnas Fecha, Nombre, Empresa, Visita a, Hora de entrada, Firma y Hora de salida.',
  },
  sheetFoodH2: {
    en: 'Food plant visitor sign-in sheet',
    es: 'Hoja de registro para plantas de alimentos',
  },
  sheetFoodBody: {
    en: 'The same columns, plus whether the visitor answered your health questions and the initials of the staff member who checked.',
    es: 'Las mismas columnas, más si el visitante contestó sus preguntas de salud y las iniciales del empleado que lo revisó.',
  },
  sheetFoodLink: {
    en: 'Download the food plant visitor sign-in sheet (PDF, 1 page)',
    es: 'Descargar la hoja de registro para plantas de alimentos (PDF, 1 página)',
  },
  sheetFoodAlt: {
    en: 'Preview of the food plant visitor sign-in sheet: the visitor columns plus Health questions answered (Y/N) and Initials of staff.',
    es: 'Vista previa de la hoja para plantas de alimentos: las columnas de visitantes más Preguntas de salud contestadas (S/N) e Iniciales del personal.',
  },
  sheetContractorH2: { en: 'Contractor sign-in sheet', es: 'Hoja de registro de contratistas' },
  sheetContractorBody: {
    en: 'Columns for the work and area, the expiry date on their certificate of insurance, and whether they signed your rules.',
    es: 'Columnas para el trabajo y el área, la fecha de vencimiento de su certificado de seguro y si firmaron sus reglas.',
  },
  sheetContractorLink: {
    en: 'Download the contractor sign-in sheet (PDF, 1 page)',
    es: 'Descargar la hoja de registro de contratistas (PDF, 1 página)',
  },
  sheetContractorAlt: {
    en: 'Preview of the contractor sign-in sheet: a blank table with the columns Date, Name, Company, Work / area, Insurance certificate expiry, Rules signed (Y/N), Time in, Time out and Signature.',
    es: 'Vista previa de la hoja de registro de contratistas: una tabla en blanco con las columnas Fecha, Nombre, Empresa, Trabajo / área, Vencimiento del certificado de seguro, Reglas firmadas (S/N), Hora de entrada, Hora de salida y Firma.',
  },
  sheetHow1: {
    en: 'Print it and write your site’s name at the top. Keep it on a clipboard where people arrive.',
    es: 'Imprímala y escriba el nombre de su sitio arriba. Téngala en una tabla donde llegan las personas.',
  },
  sheetHow2: {
    en: 'Each person fills in one row on the way in, and writes the time out when they leave.',
    es: 'Cada persona llena un renglón al entrar y escribe la hora de salida cuando se va.',
  },
  sheetHow3: {
    en: 'Number each full sheet and file it, so you can find a visit when someone asks.',
    es: 'Numere cada hoja llena y archívela, para encontrar una visita cuando se la pidan.',
  },
  sheetPaper1: {
    en: 'It can’t stop someone at the door. A sheet records an answer; someone still has to read it and act.',
    es: 'No puede detener a nadie en la puerta. La hoja anota una respuesta; alguien tiene que leerla y actuar.',
  },
  sheetPaper2: {
    en: 'It shows every earlier visitor’s name, company and signature to the next person who signs.',
    es: 'Muestra el nombre, la empresa y la firma de cada visitante anterior a la siguiente persona que firma.',
  },
  sheetPaper3: {
    en: 'It can’t tell you who is still inside during an evacuation unless everyone wrote their time out.',
    es: 'No puede decirle quién sigue adentro durante una evacuación, a menos que todos hayan escrito su hora de salida.',
  },
  sheetQ1: {
    en: 'Do I need to sign up or give an email?',
    es: '¿Tengo que registrarme o dar un correo?',
  },
  sheetA1: {
    en: 'No. The PDFs download straight away, with no account and no email.',
    es: 'No. Los PDF se descargan de inmediato, sin cuenta y sin correo.',
  },
  sheetQ2: { en: 'Can I change the columns?', es: '¿Puedo cambiar las columnas?' },
  sheetA2: {
    en: 'These files are PDFs, so they print as they are. If you need other columns, the visitor policy template on this site is a Word file you can edit.',
    es: 'Estos archivos son PDF, así que se imprimen tal como están. Si necesita otras columnas, la plantilla de política de visitantes de este sitio es un archivo de Word que puede editar.',
  },
  sheetQ3: { en: 'What size paper is it for?', es: '¿Para qué tamaño de papel es?' },
  sheetA3: {
    en: 'US Letter, landscape. It also prints on A4 if you choose “Fit to page” in the print dialog.',
    es: 'Carta (EE. UU.), horizontal. También se imprime en A4 si elige “Ajustar a la página” al imprimir.',
  },

  // /visitor-policy-template
  policyH1: {
    en: 'Free visitor and contractor entry procedure template',
    es: 'Plantilla gratis de procedimiento de entrada de visitantes y contratistas',
  },
  policyLead: {
    en: 'A written procedure for who may enter your plant and how: screening, the rules visitors sign, contractors’ insurance, signing out, evacuation and records. Download it as Word to edit, or as a PDF to read.',
    es: 'Un procedimiento escrito sobre quién puede entrar a su planta y cómo: preguntas de salud, las reglas que firman los visitantes, el seguro de los contratistas, la salida, la evacuación y los registros. Descárguelo en Word para editarlo o en PDF para leerlo.',
  },
  policyApproved: {
    en: 'Entrisa helps you keep the visitor records SQF auditors ask for. This template is the written procedure that goes with them.',
    es: 'Entrisa le ayuda a guardar los registros de visitantes que piden los auditores de SQF. Esta plantilla es el procedimiento escrito que los acompaña.',
  },
  policySqfLink: { en: 'About the SQF program (sqfi.com)', es: 'Sobre el programa SQF (sqfi.com)' },
  policyDocx: {
    en: 'Download the template (Word, 1 file)',
    es: 'Descargar la plantilla (Word, 1 archivo)',
  },
  policyPdf: {
    en: 'Download the template (PDF, 2 pages)',
    es: 'Descargar la plantilla (PDF, 2 páginas)',
  },
  policyAlt: {
    en: 'Preview of the first page of the procedure template: the title, the boxed note and the first sections.',
    es: 'Vista previa de la primera página de la plantilla: el título, la nota en un recuadro y las primeras secciones.',
  },
  policyInsideH2: { en: 'What’s in it', es: 'Qué contiene' },
  policyEntrisaNote: {
    en: 'It is written for a site that signs visitors in with Entrisa, and says what Entrisa does and does not do. If you use paper or another system, rewrite sections 4, 6 and 7 to match.',
    es: 'Está escrita para un sitio que registra a sus visitantes con Entrisa, y dice lo que Entrisa hace y no hace. Si usa papel u otro sistema, reescriba las secciones 4, 6 y 7.',
  },
  policyHow1: {
    en: 'Fill in every [square bracket]: your company, your site, the roles, and anything Entrisa does not do for you.',
    es: 'Llene cada [corchete]: su empresa, su sitio, los puestos y todo lo que Entrisa no hace por usted.',
  },
  policyHow2: {
    en: 'Delete what does not apply, and add your own rules, areas and escorts.',
    es: 'Borre lo que no aplique y agregue sus propias reglas, áreas y acompañantes.',
  },
  policyHow3: {
    en: 'Have the person who owns your food safety or security program review and sign it.',
    es: 'Pida a la persona responsable de su programa de inocuidad o seguridad que lo revise y lo firme.',
  },
  policyInApp: {
    en: 'In Entrisa, the same procedure comes filled in from your own setup: your visitor types, questions, agreements and record settings.',
    es: 'En Entrisa, el mismo procedimiento viene lleno con su propia configuración: sus tipos de visitante, preguntas, acuerdos y ajustes de registros.',
  },

  // /visitor-health-questionnaire
  healthH1: {
    en: 'Food plant visitor health questionnaire',
    es: 'Cuestionario de salud para visitantes de plantas de alimentos',
  },
  healthLead: {
    en: 'A one-page form for visitors to answer before they enter your plant. It asks the same illness questions Entrisa asks at sign-in, word for word.',
    es: 'Un formulario de una página que los visitantes contestan antes de entrar a su planta. Hace las mismas preguntas de salud que Entrisa hace al registrarse, palabra por palabra.',
  },
  healthQuestionsH2: { en: 'The questions', es: 'Las preguntas' },
  healthPdf: {
    en: 'Download the visitor health questionnaire (PDF, 1 page)',
    es: 'Descargar el cuestionario de salud para visitantes (PDF, 1 página)',
  },
  healthAlt: {
    en: 'Preview of the visitor health questionnaire: two questions with Yes and No boxes, the instruction not to enter after a yes, and lines for name, company, date and signature.',
    es: 'Vista previa del cuestionario de salud: dos preguntas con casillas de Sí y No, la instrucción de no entrar después de un sí, y líneas para nombre, empresa, fecha y firma.',
  },
  healthRuleH2: {
    en: 'The FDA rule on personnel hygiene',
    es: 'La regla de la FDA sobre higiene del personal',
  },
  healthRule: {
    en: 'Illness and hygiene in human food plants are covered by the FDA’s rule at 21 CFR 117.10. Read it to decide what your plant asks and does. This form records a visitor’s answers to the questions above, and nothing more.',
    es: 'La enfermedad y la higiene en plantas de alimentos para humanos están cubiertas por la regla de la FDA en 21 CFR 117.10. Léala para decidir qué pregunta y qué hace su planta. Este formulario solo anota las respuestas del visitante a las preguntas de arriba.',
  },
  healthRuleLink: { en: 'Read 21 CFR 117.10 (ecfr.gov)', es: 'Leer 21 CFR 117.10 (ecfr.gov)' },
  healthPhone: {
    en: 'Entrisa asks the same questions on the visitor’s phone and stops sign-in on a “yes”, with your site’s own message. It keeps that the visitor passed, never the answer.',
    es: 'Entrisa hace las mismas preguntas en el teléfono del visitante y detiene el registro con un “sí”, con el mensaje de su propio sitio. Solo guarda que el visitante pasó, nunca la respuesta.',
  },
  healthHow1: {
    en: 'Write the name and phone of the person to tell at the bottom before you print copies.',
    es: 'Escriba abajo el nombre y el teléfono de la persona a quien avisar antes de imprimir copias.',
  },
  healthHow2: {
    en: 'Hand one to each visitor at the door, and read it before they go in.',
    es: 'Entregue uno a cada visitante en la puerta y léalo antes de que entre.',
  },
  healthHow3: {
    en: 'Keep the answered forms with your visitor records for as long as your program says.',
    es: 'Guarde los formularios contestados con sus registros de visitantes el tiempo que indique su programa.',
  },

  // /qr-sign-in-poster
  posterH1: {
    en: 'Free QR code sign-in poster maker',
    es: 'Creador gratis de carteles QR para registrarse',
  },
  posterLead: {
    en: 'Make a printable “Sign in here” poster for your entrance. Paste any https link, such as your sign-in form, and print the page.',
    es: 'Haga un cartel “Regístrese aquí” para imprimir y poner en su entrada. Pegue cualquier enlace https, como su formulario de registro, e imprima la página.',
  },
  siteNameLabel: { en: 'Site name (optional)', es: 'Nombre del sitio (opcional)' },
  siteNameHint: {
    en: 'Printed under the code. Up to 60 characters.',
    es: 'Se imprime debajo del código. Hasta 60 caracteres.',
  },
  linkLabel: { en: 'Link the code opens', es: 'Enlace que abre el código' },
  linkHint: {
    en: 'Starts with https://. Up to 300 characters. It is printed in full under the code.',
    es: 'Empieza con https://. Hasta 300 caracteres. Se imprime completo debajo del código.',
  },
  languagesLegend: { en: 'Languages on the poster', es: 'Idiomas del cartel' },
  langEn: { en: 'English', es: 'Inglés' },
  langEnEs: { en: 'English and Spanish', es: 'Inglés y español' },
  makePoster: { en: 'Make my poster', es: 'Hacer mi cartel' },
  errorLinkRequired: {
    en: 'Enter the link the code should open.',
    es: 'Escriba el enlace que debe abrir el código.',
  },
  errorLinkHttps: {
    en: 'Enter a link that starts with https://, without a user name or password in it.',
    es: 'Escriba un enlace que empiece con https://, sin nombre de usuario ni contraseña.',
  },
  errorLinkLong: {
    en: 'Use a link of 300 characters or fewer.',
    es: 'Use un enlace de 300 caracteres o menos.',
  },
  errorSiteLong: {
    en: 'Use a site name of 60 characters or fewer.',
    es: 'Use un nombre de sitio de 60 caracteres o menos.',
  },
  errorSummary: { en: 'Check the form', es: 'Revise el formulario' },
  resultH1: { en: 'Your poster', es: 'Su cartel' },
  printButton: { en: 'Print poster', es: 'Imprimir cartel' },
  printFallback: {
    en: 'Use your browser’s Print command (Ctrl+P, or ⌘P on a Mac) to print the poster.',
    es: 'Use el comando Imprimir de su navegador (Ctrl+P, o ⌘P en Mac) para imprimir el cartel.',
  },
  makeAnother: { en: 'Make another poster', es: 'Hacer otro cartel' },
  signInHere: { en: 'Sign in here', es: 'Regístrese aquí' },
  scanLine: { en: 'Scan with your phone’s camera', es: 'Escanee con la cámara de su teléfono' },
  qrLabel: {
    en: 'QR code that opens the link printed below it',
    es: 'Código QR que abre el enlace impreso debajo',
  },
  posterFooter: { en: 'Poster made free at entrisa.com', es: 'Cartel hecho gratis en entrisa.com' },
  posterUpsell: {
    en: 'Want the scan to open a real sign-in with safety questions and a visitor record?',
    es: '¿Quiere que el código abra un registro real con preguntas de seguridad y un registro del visitante?',
  },
  posterHow1: {
    en: 'Print it on US Letter or A4. The code prints about 10 cm square.',
    es: 'Imprímalo en tamaño carta o A4. El código se imprime de unos 10 cm por lado.',
  },
  posterHow2: {
    en: 'Scan it with your own phone before you put it up, to check where it goes.',
    es: 'Escanéelo con su propio teléfono antes de colocarlo, para revisar a dónde lleva.',
  },
  posterHow3: {
    en: 'Put it at eye level where people arrive, out of rain and glare.',
    es: 'Colóquelo a la altura de los ojos donde llegan las personas, lejos de la lluvia y los reflejos.',
  },
} as const satisfies Record<string, Pair>;
// es: needs a native read (TOOLS_TEXT)

export type ToolsKey = keyof typeof TOOLS_TEXT;
export const t = (key: ToolsKey): string => TOOLS_TEXT[key].en;
