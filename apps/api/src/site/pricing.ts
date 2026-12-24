// The front page's pricing words (decision 0079): the yearly plan first, the
// clock (free trial, then the refund window), what is included and what is
// not. Every figure is worked out from PRICES and TRIAL_DAYS, never typed.
//
// The front page is English (decision 0046). Each line's Spanish is kept here,
// waiting for a Spanish front page; a test keeps every pair whole and free of
// the banned words (test/api/banned-words.test.ts).
// es: needs a native read
import { PRICES, REFUND_DAYS, TRIAL_DAYS } from '@app/shared/plans';
import { SAMPLE_PACKET_PATHS } from './registry.ts';

const n = String;

/** The yearly plan against twelve monthly payments. Worked out, never typed. */
export const YEARLY_SAVING = PRICES.monthly * 12 - PRICES.yearly;
export const YEARLY_PER_MONTH = (PRICES.yearly / 12).toFixed(2);

/** The refund window the Terms grant (section 4, decision 0080). */
export const REFUND_DAYS_AFTER_FIRST_CHARGE = REFUND_DAYS;

/** The sample audit packet the pricing links to (decision 0070), English. */
export const SAMPLE_PACKET_PATH: string = SAMPLE_PACKET_PATHS.en;

/** A "Not included" item and, when it has one, why it is left out (decision
 * 0111): the reason makes it read as a choice, not a gap. */
export type NotIncluded = readonly [item: string, why: string | null];

export const PRICING_TEXT = {
  yearlyBadge: {
    en: `Save $${n(YEARLY_SAVING)}, two months free`,
    es: `Ahorre $${n(YEARLY_SAVING)}, dos meses gratis`,
  },
  yearlyTier: { en: 'Yearly', es: 'Anual' },
  yearlyUnit: { en: 'per location per year', es: 'por ubicación al año' },
  yearlySub: {
    en: `$${n(PRICES.yearly)} a year, which is $${YEARLY_PER_MONTH} a month, billed yearly.`,
    es: `$${n(PRICES.yearly)} al año, que son $${YEARLY_PER_MONTH} al mes, con cobro anual.`,
  },
  monthlyTier: { en: 'Monthly', es: 'Mensual' },
  monthlyUnit: { en: 'per location per month', es: 'por ubicación al mes' },
  clockHeading: { en: 'Trial and refund', es: 'Prueba y reembolso' },
  clockTrial: {
    en: `${n(TRIAL_DAYS)}-day free trial`,
    es: `${n(TRIAL_DAYS)} días de prueba gratis`,
  },
  clockRefund: {
    en: `then ${n(REFUND_DAYS_AFTER_FIRST_CHARGE)} days to ask for a full refund`,
    es: `luego un reembolso completo si lo pide dentro de los ${n(REFUND_DAYS_AFTER_FIRST_CHARGE)} días posteriores a su primer cobro de pago`,
  },
  includedHeading: { en: 'Included', es: 'Incluido' },
  included: {
    // The records line stays last: with scheduling on, its item goes just
    // before it (home.ts). "After your plan ends", as the Terms say (section 4):
    // a subscription ends at the close of the period already paid for.
    en: [
      'Hands-on setup help for your first location',
      'Industry templates in English and Spanish',
      'Your written visitor entry procedure',
      'One-click audit packet (PDF & spreadsheet)',
      'Host alerts by email, Slack, Microsoft Teams, and Google Chat',
      'Pre-registration invites',
      '30 days to download your records after your plan ends',
    ],
    es: [
      'Ayuda práctica para configurar su primera ubicación',
      'Plantillas por industria en inglés y español',
      'Su procedimiento de entrada de visitantes por escrito',
      'Paquete de auditoría en un clic (PDF y hoja de cálculo)',
      'Alertas al anfitrión por correo, Slack, Microsoft Teams y Google Chat',
      'Invitaciones de registro previo',
      '30 días para descargar sus registros después de que termine su plan',
    ],
  },
  notIncludedHeading: { en: 'Not included', es: 'No incluido' },
  notIncluded: {
    en: [
      [
        'Printed badges',
        "visitors get a pass on their phone instead, so there's no badge printer to buy or unjam",
      ],
      ['Visitor photos', 'keeps sign-in fast, with less personal data stored'],
      ['ID scans', 'less sensitive personal data for your site to store or protect'],
      // Host alerts by email and chat are in the Included list.
      ['Text-message alerts', null],
      ['Single sign-on (SSO)', null],
    ],
    es: [
      [
        'Gafetes impresos',
        'los visitantes reciben un pase en su teléfono, así que no hay impresora de gafetes que comprar ni desatascar',
      ],
      ['Fotos de visitantes', 'mantiene el registro rápido y guarda menos datos personales'],
      [
        'Escaneo de identificaciones',
        'menos datos personales sensibles que su sitio tenga que guardar o proteger',
      ],
      ['Alertas por mensaje de texto', null],
      ['Inicio de sesión único (SSO)', null],
    ],
  },
  samplePacket: { en: 'See a sample audit packet', es: 'Ver un paquete de auditoría de ejemplo' },
  plainTerms: { en: 'Plain terms', es: 'Términos en palabras sencillas' },
} as const satisfies Record<
  string,
  {
    en: string | readonly string[] | readonly NotIncluded[];
    es: string | readonly string[] | readonly NotIncluded[];
  }
>;
