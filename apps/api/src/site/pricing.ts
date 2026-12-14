// The front page's pricing words (decision 0069): the yearly plan first, the
// clock (free trial, then the refund window), what is included and what is
// not. Every figure is worked out from PRICES and TRIAL_DAYS, never typed.
//
// The front page is English (decision 0046). Each line's Spanish is kept here,
// waiting for a Spanish front page; a test keeps every pair whole and free of
// the banned words (test/api/banned-words.test.ts).
// es: needs a native read
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';

const n = String;

/** The yearly plan against twelve monthly payments. Worked out, never typed. */
export const YEARLY_SAVING = PRICES.monthly * 12 - PRICES.yearly;
export const YEARLY_PER_MONTH = (PRICES.yearly / 12).toFixed(2);

/**
 * The refund window as the Terms in force grant it (section 4). PR-L replaces
 * it with its own wording; until then the clock says what the Terms say.
 */
export const REFUND_DAYS_AFTER_FIRST_CHARGE = 14;

/**
 * The sample audit packet (PR-B). TODO(PR-B): set this from the registry or
 * route constant PR-B adds; never a typed path. While null, no link is shown.
 */
export const SAMPLE_PACKET_PATH: string | null = null;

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
  clockHeading: { en: 'The clock', es: 'Los plazos' },
  clockTrial: {
    en: `${n(TRIAL_DAYS)}-day free trial`,
    es: `${n(TRIAL_DAYS)} días de prueba gratis`,
  },
  clockRefund: {
    en: `then a full refund on request if you cancel within ${n(REFUND_DAYS_AFTER_FIRST_CHARGE)} days after your first paid charge`,
    es: `luego un reembolso completo si lo pide y cancela dentro de los ${n(REFUND_DAYS_AFTER_FIRST_CHARGE)} días posteriores a su primer cargo`,
  },
  includedHeading: { en: 'Included', es: 'Incluido' },
  included: {
    en: [
      'Setup by us for your first location',
      'Packs in English and Spanish',
      'Your written entry procedure',
      'The audit packet',
      '30 days of access to your records after you cancel',
    ],
    es: [
      'Configuración de su primera ubicación, hecha por nosotros',
      'Paquetes en inglés y español',
      'Su procedimiento de entrada por escrito',
      'El paquete de auditoría',
      '30 días de acceso a sus registros después de cancelar',
    ],
  },
  notIncludedHeading: { en: 'Not included', es: 'No incluido' },
  notIncluded: {
    en: [
      'Printed badges',
      'Visitor photos',
      'ID scans',
      'Text-message alerts',
      'Single sign-on (SSO)',
      'Pre-registration',
    ],
    es: [
      'Gafetes impresos',
      'Fotos de visitantes',
      'Escaneo de identificaciones',
      'Alertas por mensaje de texto',
      'Inicio de sesión único (SSO)',
      'Registro previo',
    ],
  },
  samplePacket: { en: 'See a sample audit packet', es: 'Ver un paquete de auditoría de ejemplo' },
  plainTerms: { en: 'Plain terms', es: 'Términos en palabras sencillas' },
} as const satisfies Record<
  string,
  { en: string | readonly string[]; es: string | readonly string[] }
>;
