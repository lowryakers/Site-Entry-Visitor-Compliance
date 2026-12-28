// Every email the product sends, in both languages. Plain text: it reaches
// every inbox, and a sign-in link needs nothing more.
import type { Language } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { ATTRIBUTION_MAX, FEEDBACK_MAX, QUOTE_MAX } from '@app/shared/testimonial';
import { z } from 'zod';

export interface RenderedEmail {
  /** The template it came from, for logs (decision 0123): never its text. */
  template?: string;
  subject: string;
  text: string;
  /** For an email whose point is a sign-in link: the HTML part's button and
   * the line under it, in the email's language. The text part is unchanged. */
  cta?: Cta;
  /**
   * An email someone can stop (decision 0099): the address for the
   * List-Unsubscribe and List-Unsubscribe-Post (one-click) headers.
   */
  listUnsubscribe?: string;
}

export interface Cta {
  label: string;
  /** Introduces the link written out under the button. */
  fallback: string;
}

const FALLBACK = {
  en: 'Button not working? Paste this link into your browser:',
  es: '¿El botón no funciona? Pegue este enlace en su navegador:',
} as const;
/** The button's words for each sign-in email, in both languages. */
const BUTTON = {
  signIn: { en: 'Sign in to Entrisa', es: 'Iniciar sesión en Entrisa' },
  confirm: { en: 'Confirm email and sign in', es: 'Confirmar correo y entrar' },
  invite: { en: 'Accept invite', es: 'Aceptar invitación' },
  visitorInvite: { en: 'Get ready for your visit', es: 'Prepare su visita' },
} as const;
const cta = (language: Language, label: { en: string; es: string }): Cta => ({
  label: label[language],
  fallback: FALLBACK[language],
});

const LinkData = z.object({ link: z.url(), organizationName: z.string(), name: z.string() });
const InviteData = LinkData.extend({ invitedBy: z.string() });
// A visitor's invite (decision 0088): the link is cleared from the row once sent.
const VisitorInviteData = z.strictObject({
  link: z.url(),
  name: z.string(),
  organizationName: z.string(),
  locationName: z.string(),
  day: z.string(),
  invitedBy: z.string(),
});

// To Entrisa (decision 0074): the site's name and where to look, nothing else.
const SetupHelpData = z.strictObject({ organizationName: z.string(), link: z.url() });

const ExpiringData = z.object({
  organizationName: z.string(),
  documents: z.array(
    z.object({ name: z.string(), company: z.string().nullable(), expiresOn: z.iso.date() }),
  ),
});

// To the contractor (decision 0099): their first name, the site's name, the
// certificate's last day, the upload link and the opt-out. Cleared once sent.
const CertificateExpiringData = z.strictObject({
  siteName: z.string(),
  firstName: z.string(),
  kind: z.literal('insurance'),
  expiresOn: z.iso.date(),
  link: z.url(),
  stopLink: z.url(),
});

/**
 * The postal footer for email someone can stop (decision 0099), in the style
 * of the lead emails' (leads/copy.ts): the company and its mailing address.
 */
export const MAILING_ADDRESS = `${COMPANY.legalName}, ${COMPANY.mailingAddress}`;
export const STOP_FOOTER: Record<Language, (url: string) => string> = {
  en: (url) => `--\n${MAILING_ADDRESS}\nDon't want these emails? Unsubscribe: ${url}`,
  // es: needs a native read
  es: (url) => `--\n${MAILING_ADDRESS}\n¿No quiere recibir estos correos? Darse de baja: ${url}`,
};

const ArrivalData = z.object({
  organizationName: z.string(),
  locationName: z.string(),
  hostName: z.string(),
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorType: z.string(),
  at: z.string(),
  notes: z.array(z.string()),
});
type ArrivalData = z.infer<typeof ArrivalData>;

/** To each owner, when an admin adds a location and so raises the plan (decision 0095). */
const LocationAddedData = z.object({
  organizationName: z.string(),
  locationName: z.string(),
  addedBy: z.string(),
  locations: z.number().int().positive(),
  link: z.url(),
});
type LocationAddedData = z.infer<typeof LocationAddedData>;

const CancelFeedbackData = z.object({
  organizationName: z.string(),
  ownerName: z.string(),
  ownerEmail: z.email(),
  plan: z.enum(['monthly', 'yearly']).nullable(),
  reason: z.enum(['missing_feature', 'switching', 'other']),
  text: z.string().min(1).max(1000),
});
type CancelFeedbackData = z.infer<typeof CancelFeedbackData>;
/** To the company's own inbox: what would make Entrisa easier (decision 0101). */
const FeatureRequestData = z.strictObject({
  organizationName: z.string(),
  senderName: z.string(),
  senderEmail: z.email(),
  role: z.enum(['owner', 'admin', 'staff']),
  page: z.string(),
  text: z.string().min(1),
});
type FeatureRequestData = z.infer<typeof FeatureRequestData>;
/** The owner's reason, in the words the cancel page showed them. */
const CANCEL_REASON = {
  missing_feature: {
    en: 'It’s missing something we need',
    es: 'Le falta algo que necesitamos',
  },
  switching: { en: 'We’re switching to another tool', es: 'Estamos cambiando a otra herramienta' },
  other: { en: 'Something else', es: 'Otro motivo' },
} as const;
// The owner's testimonial prompt (decision 0103), to the company's inbox.
const testimonialText = (max: number) => z.string().min(1).max(max).optional();
const TestimonialData = z.discriminatedUnion('rating', [
  z.object({
    organizationName: z.string(),
    ownerName: z.string(),
    ownerEmail: z.email(),
    action: z.literal('sent'),
    rating: z.literal('good'),
    quote: testimonialText(QUOTE_MAX),
    name: testimonialText(ATTRIBUTION_MAX),
    title: testimonialText(ATTRIBUTION_MAX),
    company: testimonialText(ATTRIBUTION_MAX),
    okToPublish: z.boolean(),
  }),
  z.object({
    organizationName: z.string(),
    ownerName: z.string(),
    ownerEmail: z.email(),
    action: z.literal('sent'),
    rating: z.enum(['okay', 'poor']),
    feedback: testimonialText(FEEDBACK_MAX),
  }),
]);
type TestimonialData = z.infer<typeof TestimonialData>;
/** The owner's choice, in the words the prompt showed them. */
const TESTIMONIAL_RATING = {
  good: { en: 'Working well', es: 'Funciona bien' },
  okay: { en: 'It’s OK', es: 'Más o menos' },
  poor: { en: 'Not well', es: 'No funciona bien' },
} as const;

const PLAN_NAME = {
  monthly: { en: 'monthly', es: 'mensual' },
  yearly: { en: 'yearly', es: 'anual' },
} as const;

// The 60-day refund (decision 0080): the amount and the dates, never card details.
const GuaranteeData = z.object({
  organizationName: z.string(),
  amountCents: z.int().nonnegative(),
  refundedAt: z.iso.datetime({ offset: true }),
  recordsUntil: z.iso.datetime({ offset: true }),
  timeZone: z.string(),
});
type GuaranteeData = z.infer<typeof GuaranteeData>;
const GuaranteeNoticeData = GuaranteeData.extend({ ownerName: z.string(), ownerEmail: z.email() });
/** A free month added as credit (decision 0098): to the owners of the site credited. */
const ReferralCreditData = z.strictObject({
  organizationName: z.string(),
  /** The site that was referred: in the referrer's email alone. */
  referredName: z.string().optional(),
  amountCents: z.number().int().positive(),
  link: z.url(),
});
type ReferralCreditData = z.infer<typeof ReferralCreditData>;

/** The postal footer of the referral emails (decision 0098). */
export const POSTAL_FOOTER: Record<Language, string> = {
  en: `${COMPANY.product} is a product of ${COMPANY.legalName}, ${COMPANY.mailingAddress}.`,
  // es: needs a native read
  es: `${COMPANY.product} es un producto de ${COMPANY.legalName}, ${COMPANY.mailingAddress}.`,
};

const dollars = (cents: number) => `$${(cents / 100).toFixed(2)}`;
/** A day in the site's time zone, in the email's language: "Feb 12, 2027", "12 feb 2027". */
const day = (iso: string, timeZone: string, language: Language) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone }).format(new Date(iso));

const who = (d: ArrivalData) => (d.company ? `${d.visitorName} (${d.company})` : d.visitorName);

// ── Staff emails (decision 0085) ────────────────────────────────────────────
// Names, counts and times only. Never a screening answer, a phone number or a
// visitor's email: the daily log can go to an address outside the account.
const AlertFailedData = z.strictObject({
  organizationName: z.string(),
  hosts: z.array(z.strictObject({ name: z.string(), email: z.string() })).min(1),
  link: z.url(),
});
const WeeklyData = z.strictObject({
  organizationName: z.string(),
  /** The week's Monday, written out in the email's language. */
  weekOf: z.string(),
  signIns: z.number().int().min(0),
  alertsSent: z.number().int().min(0),
  alertsFailed: z.number().int().min(0),
  /** The week's records seals, oldest first; a day not sealed is absent (decision 0082). */
  seals: z
    .array(z.strictObject({ day: z.iso.date(), hash: z.string().regex(/^[0-9a-f]{64}$/) }))
    .max(7),
  link: z.url(),
});
const DailyLogData = z.strictObject({
  organizationName: z.string(),
  /** The day, written out in the email's language. */
  day: z.string(),
  visits: z
    .array(
      z.strictObject({
        in: z.string(),
        out: z.string().nullable(),
        outMethod: z.enum(['self', 'host', 'replaced', 'auto']).nullable(),
        name: z.string(),
        company: z.string().nullable(),
        type: z.string(),
        host: z.string().nullable(),
        location: z.string().nullable(),
      }),
    )
    .min(1),
});
type DailyLogData = z.infer<typeof DailyLogData>;

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** The week's seals, one per line: the day, then its whole SHA-256. */
function sealLines(seals: z.infer<typeof WeeklyData>['seals'], language: Language): string {
  const es = language === 'es';
  if (!seals.length)
    return es
      ? 'Sellos de los registros: ningún día de esta semana tiene sello todavía.'
      : 'Records seals: no day of this week is sealed yet.';
  const day = new Intl.DateTimeFormat(language, {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    timeZone: 'UTC',
  });
  const lines = seals.map((x) => `- ${day.format(new Date(`${x.day}T00:00:00Z`))}: ${x.hash}`);
  return `${es ? 'Sellos de los registros de la semana' : 'The week’s records seals'}:\n${lines.join('\n')}`;
}

function logLine(v: DailyLogData['visits'][number], language: Language): string {
  const es = language === 'es';
  const out =
    v.out === null
      ? es
        ? 'sigue registrado'
        : 'still signed in'
      : v.outMethod === 'auto'
        ? es
          ? `cerrado automáticamente ${v.out}`
          : `closed automatically ${v.out}`
        : v.out;
  const who = v.company ? `${v.name} (${v.company})` : v.name;
  const parts = [`${v.in} – ${out}`, who, v.type];
  if (v.host) parts.push(`${es ? 'anfitrión' : 'host'}: ${v.host}`);
  if (v.location) parts.push(v.location);
  return `- ${parts.join(', ')}`;
}

// ── Bookings (decision 0047) ────────────────────────────────────────────────
const BookingEmailData = z.object({
  change: z.enum(['confirmed', 'updated', 'approved', 'requested', 'canceled']),
  kind: z.enum(['delivery', 'pickup', 'visit']),
  /** The slot in the site's time zone, with the zone's short name. */
  when: z.string(),
  organizationName: z.string(),
  locationName: z.string(),
  address: z.string().nullable(),
  instructions: z.string().nullable(),
  code: z.string(),
  reference: z.string().nullable(),
  /** Only in the first email: the tokens are stored as hashes, never kept to send again. */
  detailsLink: z.url().nullable(),
  manageLink: z.url().nullable(),
  canceledBy: z.enum(['booker', 'staff']).nullable(),
});
type BookingEmailData = z.infer<typeof BookingEmailData>;
const BookingStaffData = z.object({
  name: z.string(),
  kind: z.enum(['delivery', 'pickup', 'visit']),
  when: z.string(),
  company: z.string(),
  locationName: z.string(),
  link: z.url(),
});
const KIND_LABEL = {
  delivery: { en: 'Delivery', es: 'Entrega' },
  pickup: { en: 'Pickup', es: 'Recogida' },
  visit: { en: 'Visit', es: 'Visita' },
} as const;
const site = (d: BookingEmailData) => `${d.organizationName}, ${d.locationName}`;

/** The confirmation's body: what, when, where, the code, then the links. */
function bookingBody(d: BookingEmailData, language: Language, opening: string): string {
  const es = language === 'es';
  const lines = [opening, `${es ? 'Código de confirmación' : 'Confirmation code'}:\n\n${d.code}`];
  const facts = [
    d.reference ? `${es ? 'Referencia' : 'Reference'}: ${d.reference}` : null,
    d.address ? `${es ? 'Dirección' : 'Address'}: ${d.address}` : null,
    d.instructions ? `${es ? 'Indicaciones' : 'Instructions'}: ${d.instructions}` : null,
  ].filter((x) => x !== null);
  if (facts.length) lines.push(facts.join('\n'));
  if (d.detailsLink)
    lines.push(
      es
        ? `Agregar conductor y conocimiento de embarque: ${d.detailsLink}\n(puede reenviar este enlace a su transportista o agente)`
        : `Add driver and BOL: ${d.detailsLink}\n(you can forward this to your carrier or broker)`,
    );
  if (d.manageLink)
    lines.push(
      es ? `Cambiar o cancelar: ${d.manageLink}` : `Reschedule or cancel: ${d.manageLink}`,
    );
  if (d.detailsLink)
    lines.push(
      es ? `Código QR para registrarse: ${d.detailsLink}` : `Check-in QR: ${d.detailsLink}`,
    );
  if (!d.detailsLink && !d.manageLink)
    lines.push(
      es
        ? 'Los enlaces de su primer correo siguen funcionando.'
        : 'The links in your first email still work.',
    );
  lines.push(
    es
      ? 'No necesita hacer nada más. Si no agrega los datos del conductor, el conductor se registra en el andén como siempre y da el nombre de la empresa o el código.'
      : 'Nothing else is needed. If no driver details are added, the driver checks in at the dock as usual and gives the company name or the code.',
  );
  return lines.join('\n\n');
}

export const TEMPLATES = {
  login_link: {
    data: LinkData,
    render: (d: z.infer<typeof LinkData>, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            cta: cta('es', BUTTON.signIn),
            subject: `Su enlace para entrar a ${d.organizationName}`,
            text: `Hola ${d.name}:\n\nUse este enlace para entrar a ${d.organizationName}. Funciona una sola vez y vence en 15 minutos.\n\n${d.link}\n\nSi usted no lo pidió, puede ignorar este correo.`,
          }
        : {
            cta: cta('en', BUTTON.signIn),
            subject: `Your sign-in link for ${d.organizationName}`,
            text: `Hi ${d.name},\n\nUse this link to sign in to ${d.organizationName}. It works once and expires in 15 minutes.\n\n${d.link}\n\nIf you didn't ask for it, you can ignore this email.`,
          },
  },
  welcome_link: {
    data: LinkData,
    render: (d: z.infer<typeof LinkData>, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            cta: cta('es', BUTTON.confirm),
            subject: `Bienvenido: confirme su correo para ${d.organizationName}`,
            text: `Hola ${d.name}:\n\nSu sitio ${d.organizationName} está listo. Use este enlace para confirmar su correo y entrar. Funciona una sola vez y vence en 15 minutos.\n\n${d.link}`,
          }
        : {
            cta: cta('en', BUTTON.confirm),
            subject: `Welcome: confirm your email for ${d.organizationName}`,
            text: `Hi ${d.name},\n\nYour site ${d.organizationName} is ready. Use this link to confirm your email and sign in. It works once and expires in 15 minutes.\n\n${d.link}`,
          },
  },
  invite_link: {
    data: InviteData,
    render: (d: z.infer<typeof InviteData>, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            cta: cta('es', BUTTON.invite),
            subject: `${d.invitedBy} le invitó a ${d.organizationName} en Entrisa`,
            text: `Hola ${d.name}:\n\n${d.invitedBy} le invitó a ver quién está en ${d.organizationName} y sus registros de visitas, en Entrisa. Use este enlace para entrar. Funciona una sola vez, durante 7 días.\n\n${d.link}\n\nDespués, para entrar de nuevo, pida un enlace nuevo con este mismo correo.`,
          }
        : {
            cta: cta('en', BUTTON.invite),
            subject: `${d.invitedBy} invited you to ${d.organizationName} on Entrisa`,
            text: `Hi ${d.name},\n\n${d.invitedBy} invited you to see who is on site at ${d.organizationName} and its visit records, on Entrisa. Use this link to sign in. It works once, for 7 days.\n\n${d.link}\n\nAfter that, to sign in again, ask for a new link with this same email.`,
          },
  },
  visitor_invite: {
    data: VisitorInviteData,
    render: (d: z.infer<typeof VisitorInviteData>, language: Language): RenderedEmail => {
      // A name may hold line breaks; a subject is one line.
      const site = `${d.organizationName}, ${d.locationName}`.replace(/[\r\n]+/g, ' ');
      return language === 'es'
        ? {
            // es: needs a native read
            cta: cta('es', BUTTON.visitorInvite),
            subject: `Su visita a ${site}: ${d.day}`,
            text: `Hola ${d.name}:\n\n${d.invitedBy} le espera en ${site} el ${d.day}.\n\nAntes de llegar, use este enlace para dar sus datos, firmar los acuerdos del sitio y agregar los documentos que se pidan. Al llegar, escanee el código QR de la entrada con este mismo teléfono y conteste las preguntas de salud allí.\n\n${d.link}\n\nEl enlace funciona hasta el final del día siguiente a su visita.`,
          }
        : {
            cta: cta('en', BUTTON.visitorInvite),
            subject: `Your visit to ${site}: ${d.day}`,
            text: `Hi ${d.name},\n\n${d.invitedBy} is expecting you at ${site} on ${d.day}.\n\nBefore you arrive, use this link to give your details, sign the site's agreements and add any documents it asks for. When you arrive, scan the QR code at the entrance with this same phone and answer the screening questions there.\n\n${d.link}\n\nThe link works until the end of the day after your visit.`,
          };
    },
  },
  setup_help_request: {
    data: SetupHelpData,
    render: (d: z.infer<typeof SetupHelpData>, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            subject: `${d.organizationName} pide ayuda para configurar su sitio`,
            text: `${d.organizationName} envió una foto o un PDF del formulario que usa hoy, para que Entrisa configure su sitio. Se borra solo a los 30 días.\n\nPara verlo, el dueño del sitio invita a Entrisa como ayudante (Configuración, Equipo). Después entre y ábralo aquí:\n\n${d.link}`,
          }
        : {
            subject: `${d.organizationName} asked for setup help`,
            text: `${d.organizationName} sent a photo or PDF of the form it uses today, for Entrisa to set up its site. It is deleted by itself after 30 days.\n\nTo see it, the site's owner invites Entrisa as helper (Setup, Team). Then sign in and open it here:\n\n${d.link}`,
          },
  },
  documents_expiring: {
    data: ExpiringData,
    render: (d: z.infer<typeof ExpiringData>, language: Language): RenderedEmail => {
      const lines = d.documents.map(
        (x) => `- ${x.name}${x.company ? ` (${x.company})` : ''}: ${x.expiresOn}`,
      );
      return language === 'es'
        ? {
            subject: `${d.organizationName}: certificados de seguro por vencer`,
            text: `Estos certificados de seguro vencen pronto. Pida el nuevo antes de la próxima visita:\n\n${lines.join('\n')}\n\nCuando vuelvan, el sitio les pedirá el nuevo al registrarse.`,
          }
        : {
            subject: `${d.organizationName}: insurance certificates expiring soon`,
            text: `These certificates of insurance expire soon. Ask for the new one before the next visit:\n\n${lines.join('\n')}\n\nWhen they come back, the sign-in will ask them for the new one.`,
          };
    },
  },
  certificate_expiring: {
    data: CertificateExpiringData,
    render: (d: z.infer<typeof CertificateExpiringData>, language: Language): RenderedEmail => {
      // A name may hold line breaks; a subject is one line.
      const site = d.siteName.replace(/[\r\n]+/g, ' ');
      const on = day(`${d.expiresOn}T12:00:00Z`, 'UTC', language);
      return language === 'es'
        ? {
            // es: needs a native read
            subject: `${site}: su certificado de seguro vence el ${on}`,
            text: `Hola ${d.firstName}:\n\n${site}: su certificado de seguro vence el ${on}. Puede subir el nuevo aquí:\n\n${d.link}\n\nEl enlace funciona hasta 30 días después de esa fecha. También puede traerlo en su próxima visita.\n\nEntrisa le envía este correo de parte de ${site}, donde usted se registró.\n\n${STOP_FOOTER.es(d.stopLink)}`,
            listUnsubscribe: d.stopLink,
          }
        : {
            subject: `${site}: your certificate of insurance expires on ${on}`,
            text: `Hi ${d.firstName},\n\n${site}: your certificate of insurance expires on ${on}. You can upload the new one here:\n\n${d.link}\n\nThe link works until 30 days after that date. You can also bring it to your next visit.\n\nEntrisa sends this for ${site}, where you signed in.\n\n${STOP_FOOTER.en(d.stopLink)}`,
            listUnsubscribe: d.stopLink,
          };
    },
  },
  visitor_arrived: {
    data: ArrivalData,
    render: (d: ArrivalData, language: Language): RenderedEmail => {
      const notes = d.notes.length ? `\n\n${d.notes.join('\n')}` : '';
      return language === 'es'
        ? {
            subject: `${who(d)} llegó a ${d.locationName} y pregunta por usted`,
            text: `Hola ${d.hostName}:\n\n${who(d)}, ${d.visitorType.toLowerCase()}, se registró en ${d.locationName} a las ${d.at} y está aquí para reunirse con usted.${notes}`,
          }
        : {
            subject: `${who(d)} is here to see you at ${d.locationName}`,
            text: `Hi ${d.hostName},\n\n${who(d)}, ${d.visitorType.toLowerCase()}, signed in at ${d.locationName} at ${d.at} and is here to see you.${notes}`,
          };
    },
  },
  visitor_stopped: {
    data: ArrivalData,
    render: (d: ArrivalData, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            subject: `${who(d)} no pudo registrarse en ${d.locationName}`,
            text: `Hola ${d.hostName}:\n\n${who(d)} vino a ${d.locationName} para reunirse con usted, pero el registro del sitio no le permitió entrar (${d.at}). Puede estar esperando en la entrada.`,
          }
        : {
            subject: `${who(d)} could not sign in at ${d.locationName}`,
            text: `Hi ${d.hostName},\n\n${who(d)} came to see you at ${d.locationName}, but the site's sign-in did not let them in (${d.at}). They may be waiting at the entrance.`,
          },
  },
  booking_confirmed: {
    data: BookingEmailData,
    render: (d: BookingEmailData, language: Language): RenderedEmail => {
      const kind = KIND_LABEL[d.kind][language];
      if (language === 'es') {
        const head = { confirmed: 'Reservado', updated: 'Actualizado', approved: 'Confirmado' }[
          d.change as 'confirmed' | 'updated' | 'approved'
        ];
        return {
          subject: `${head}: ${kind} en ${d.locationName}, ${d.when} (${d.code})`,
          text: bookingBody(
            d,
            'es',
            d.change === 'updated'
              ? `Su ${kind.toLowerCase()} en ${site(d)} cambió a ${d.when}.`
              : `Su ${kind.toLowerCase()} en ${site(d)} está reservada para ${d.when}.`,
          ),
        };
      }
      const head = { confirmed: 'Booked', updated: 'Updated', approved: 'Confirmed' }[
        d.change as 'confirmed' | 'updated' | 'approved'
      ];
      return {
        subject: `${head}: ${kind} at ${d.locationName}, ${d.when} (${d.code})`,
        text: bookingBody(
          d,
          'en',
          d.change === 'updated'
            ? `Your ${kind.toLowerCase()} at ${site(d)} moved to ${d.when}.`
            : `Your ${kind.toLowerCase()} at ${site(d)} is booked for ${d.when}.`,
        ),
      };
    },
  },
  booking_requested: {
    data: BookingEmailData,
    render: (d: BookingEmailData, language: Language): RenderedEmail => {
      const kind = KIND_LABEL[d.kind][language];
      return language === 'es'
        ? {
            subject: `Solicitud enviada: ${kind} en ${d.locationName}, ${d.when} (${d.code})`,
            text: bookingBody(
              d,
              'es',
              `Su solicitud de ${kind.toLowerCase()} en ${site(d)} para ${d.when} fue enviada. El sitio la confirmará por correo.`,
            ),
          }
        : {
            subject: `Request sent: ${kind} at ${d.locationName}, ${d.when} (${d.code})`,
            text: bookingBody(
              d,
              'en',
              `Your ${kind.toLowerCase()} request at ${site(d)} for ${d.when} was sent. The site will confirm it by email.`,
            ),
          };
    },
  },
  booking_canceled: {
    data: BookingEmailData,
    render: (d: BookingEmailData, language: Language): RenderedEmail => {
      const kind = KIND_LABEL[d.kind][language];
      const bySite = d.canceledBy === 'staff';
      return language === 'es'
        ? {
            subject: `Cancelado: ${kind} en ${d.locationName}, ${d.when} (${d.code})`,
            text: `Su ${kind.toLowerCase()} en ${site(d)} para ${d.when} fue cancelada${bySite ? ' por el sitio' : ''}.\n\nCódigo: ${d.code}\n\nSi aún necesita venir, reserve otra hora en la página de reservas del sitio.`,
          }
        : {
            subject: `Canceled: ${kind} at ${d.locationName}, ${d.when} (${d.code})`,
            text: `Your ${kind.toLowerCase()} at ${site(d)} for ${d.when} was canceled${bySite ? ' by the site' : ''}.\n\nCode: ${d.code}\n\nIf you still need to come, book another time on the site's booking page.`,
          };
    },
  },
  booking_request_staff: {
    data: BookingStaffData,
    render: (d: z.infer<typeof BookingStaffData>, language: Language): RenderedEmail => {
      const kind = KIND_LABEL[d.kind][language];
      return language === 'es'
        ? {
            subject: `Nueva solicitud de reserva: ${kind}, ${d.company}, ${d.when}`,
            text: `Hola ${d.name}:\n\n${d.company} pidió una ${kind.toLowerCase()} en ${d.locationName} para ${d.when}. Apruébela o recházela en el horario:\n\n${d.link}`,
          }
        : {
            subject: `New booking request: ${kind}, ${d.company}, ${d.when}`,
            text: `Hi ${d.name},\n\n${d.company} asked to book a ${kind.toLowerCase()} at ${d.locationName} for ${d.when}. Approve or decline it on the schedule:\n\n${d.link}`,
          };
    },
  },
  // To the owners (decision 0085): host alerts the outbox gave up on.
  host_alert_failed: {
    data: AlertFailedData,
    render: (d: z.infer<typeof AlertFailedData>, language: Language): RenderedEmail => {
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      const lines = d.hosts.map((h) => `- ${h.name} (${h.email})`).join('\n');
      return language === 'es'
        ? {
            subject: `${site}: un aviso a un anfitrión no llegó`,
            text: `Estos avisos de ${d.organizationName} no se pudieron enviar, así que el anfitrión no supo que llegó su visitante:\n\n${lines}\n\nRevise cada correo en Configuración, Anfitriones, y corríjalo si está mal. Anfitriones y En el sitio muestran una nota roja hasta que un aviso llegue.\n\n${d.link}\n\nRecibe este correo porque es dueño de ${d.organizationName} en Entrisa. Para dejar de recibirlo, corrija o quite el anfitrión en Configuración, Anfitriones.`,
          }
        : {
            subject: `${site}: an alert to a host didn't go through`,
            text: `These alerts at ${d.organizationName} could not be sent, so the host was not told their visitor arrived:\n\n${lines}\n\nCheck each address in Setup, Hosts, and fix it if it is wrong. Hosts and On site show a red note until an alert goes through.\n\n${d.link}\n\nYou get this email because you own ${d.organizationName} on Entrisa. To stop it, fix or remove the host in Setup, Hosts.`,
          };
    },
  },
  // To the owners (decision 0085): last week in one line.
  weekly_summary: {
    data: WeeklyData,
    render: (d: z.infer<typeof WeeklyData>, language: Language): RenderedEmail => {
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      return language === 'es'
        ? {
            subject: `${site}, semana del ${d.weekOf}: ${count(d.signIns, 'registro', 'registros')}`,
            text: `${d.organizationName}, semana del ${d.weekOf}: ${count(d.signIns, 'registro', 'registros')}, ${count(d.alertsSent, 'aviso enviado', 'avisos enviados')} a anfitriones, ${count(d.alertsFailed, 'fallido', 'fallidos')}.\n\n${sealLines(d.seals, 'es')}\n\nPuede desactivar este correo semanal en Configuración, Correos:\n\n${d.link}`,
          }
        : {
            subject: `${site}, week of ${d.weekOf}: ${count(d.signIns, 'sign-in', 'sign-ins')}`,
            text: `${d.organizationName}, week of ${d.weekOf}: ${count(d.signIns, 'sign-in', 'sign-ins')}, ${count(d.alertsSent, 'host alert', 'host alerts')} sent, ${d.alertsFailed} failed.\n\n${sealLines(d.seals, 'en')}\n\nTurn this weekly email off in Setup, Emails:\n\n${d.link}`,
          };
    },
  },
  // To the address an owner chose (decision 0085), which may be outside the
  // site's team: yesterday's sign-ins, nothing a visitor answered.
  daily_log: {
    data: DailyLogData,
    render: (d: DailyLogData, language: Language): RenderedEmail => {
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      const lines = d.visits.map((v) => logLine(v, language)).join('\n');
      return language === 'es'
        ? {
            subject: `${site}, registros del ${d.day}: ${count(d.visits.length, 'visita', 'visitas')}`,
            text: `${d.organizationName}, ${d.day}: ${count(d.visits.length, 'visita', 'visitas')}.\n\n${lines}\n\nUn dueño de ${d.organizationName} pidió en Entrisa que este registro llegue a este correo cada mañana. Para dejar de recibirlo, pídale que lo cambie en Configuración, Correos.`,
          }
        : {
            subject: `${site}, sign-ins on ${d.day}: ${count(d.visits.length, 'visit', 'visits')}`,
            text: `${d.organizationName}, ${d.day}: ${count(d.visits.length, 'visit', 'visits')}.\n\n${lines}\n\nAn owner of ${d.organizationName} asked Entrisa to send this log to this address each morning. To stop it, ask them to change it in Setup, Emails.`,
          };
    },
  },
  // To the company's own inbox: why an owner is cancelling, so it can be answered (decision 0038).
  cancel_feedback: {
    data: CancelFeedbackData,
    render: (d: CancelFeedbackData, language: Language): RenderedEmail => {
      const plan = d.plan ? PLAN_NAME[d.plan][language] : '—';
      // A site's name may hold line breaks; a subject is one line.
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      return language === 'es'
        ? {
            subject: `${site} está cancelando: ${CANCEL_REASON[d.reason].es}`,
            text: `${d.ownerName} (${d.ownerEmail}), dueño de ${d.organizationName}, está cancelando.\n\nPlan: ${plan}\nMotivo: ${CANCEL_REASON[d.reason].es}\n\n${d.text}\n\nResponda a ${d.ownerEmail}.`,
          }
        : {
            subject: `${site} is cancelling: ${CANCEL_REASON[d.reason].en}`,
            text: `${d.ownerName} (${d.ownerEmail}), owner of ${d.organizationName}, is cancelling.\n\nPlan: ${plan}\nReason: ${CANCEL_REASON[d.reason].en}\n\n${d.text}\n\nReply to ${d.ownerEmail}.`,
          };
    },
  },
  // To the company's own inbox: an owner's answer to the testimonial prompt
  // (decision 0103). Publishing is by hand: the email says plainly whether the
  // owner ticked "OK to publish", and a quote without it is marked not OK.
  testimonial: {
    data: TestimonialData,
    render: (d: TestimonialData, language: Language): RenderedEmail => {
      // A site's name may hold line breaks; a subject is one line.
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      const rating = TESTIMONIAL_RATING[d.rating][language];
      if (language === 'es') {
        const who = `${d.ownerName} (${d.ownerEmail}), dueño de ${d.organizationName}, respondió «¿Cómo le funciona Entrisa en su planta?».`;
        if (d.rating === 'good') {
          const consent = d.okToPublish
            ? 'Se puede publicar en entrisa.com: SÍ, el dueño marcó la casilla.'
            : 'NO se puede publicar: el dueño no marcó la casilla. Manténgalo privado.';
          return {
            // es: needs a native read
            subject: `${site}: testimonio, ${rating}${d.okToPublish ? ' (se puede publicar)' : ' (no publicar)'}`,
            // es: needs a native read
            text: `${who}\n\nRespuesta: ${rating}\nCita: ${d.quote ? `«${d.quote}»` : '(ninguna)'}\nNombre: ${d.name ?? '—'}\nCargo: ${d.title ?? '—'}\nEmpresa: ${d.company ?? '—'}\n\n${consent}\n\nNo se publicó nada. Publicar es a mano.\n\nResponda a ${d.ownerEmail}.`,
          };
        }
        return {
          // es: needs a native read
          subject: `${site}: comentarios privados, ${rating}`,
          // es: needs a native read
          text: `${who}\n\nRespuesta: ${rating}\n¿Qué podríamos mejorar?\n${d.feedback ?? '(no escribió nada)'}\n\nComentarios privados: no se publican.\n\nResponda a ${d.ownerEmail}.`,
        };
      }
      const who = `${d.ownerName} (${d.ownerEmail}), owner of ${d.organizationName}, answered "How’s Entrisa working for your plant?"`;
      if (d.rating === 'good') {
        const consent = d.okToPublish
          ? 'OK to publish on entrisa.com: YES, the owner ticked the box.'
          : 'NOT OK to publish: the owner did not tick the box. Keep it private.';
        return {
          subject: `${site}: testimonial, ${rating}${d.okToPublish ? ' (OK to publish)' : ' (not OK to publish)'}`,
          text: `${who}\n\nAnswer: ${rating}\nQuote: ${d.quote ? `"${d.quote}"` : '(none)'}\nName: ${d.name ?? '—'}\nTitle: ${d.title ?? '—'}\nCompany: ${d.company ?? '—'}\n\n${consent}\n\nNothing was published. Publishing is by hand.\n\nReply to ${d.ownerEmail}.`,
        };
      }
      return {
        subject: `${site}: private feedback, ${rating}`,
        text: `${who}\n\nAnswer: ${rating}\nWhat could we do better?\n${d.feedback ?? '(nothing written)'}\n\nPrivate feedback: not for publishing.\n\nReply to ${d.ownerEmail}.`,
      };
    },
  },
  // To the company's own inbox (decision 0101): read by Entrisa, so English
  // whatever language the sender uses the app in.
  feature_request: {
    data: FeatureRequestData,
    render: (d: FeatureRequestData): RenderedEmail => {
      // A site's name may hold line breaks; a subject is one line.
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      return {
        subject: `Feature request from ${site}`,
        text: `${d.senderName} (${d.senderEmail}), ${d.role} at ${d.organizationName}, asked:\n\n${d.text}\n\nSent from: ${d.page}\n\nReply to ${d.senderEmail}.`,
      };
    },
  },
  // To the owner who asked for the 60-day refund (decision 0080), in their language.
  guarantee_refunded: {
    data: GuaranteeData,
    render: (d: GuaranteeData, language: Language): RenderedEmail => {
      const amount = dollars(d.amountCents);
      const on = day(d.refundedAt, d.timeZone, language);
      const until = day(d.recordsUntil, d.timeZone, language);
      return language === 'es'
        ? {
            // es: needs a native read
            subject: `Reembolsamos ${amount} y su plan de Entrisa terminó`,
            text: `Reembolsamos ${amount} el ${on}. Suele aparecer en su estado de cuenta en 5 a 10 días hábiles.\n\nEl plan de ${d.organizationName} terminó. Puede entrar y descargar sus registros hasta el ${until}.\n\n¿Preguntas? Responda a este correo o escriba a ${COMPANY.email}.`,
          }
        : {
            subject: `We refunded ${amount} and your Entrisa plan has ended`,
            text: `We refunded ${amount} on ${on}. It usually shows on your statement in 5 to 10 business days.\n\nThe plan for ${d.organizationName} has ended. You can sign in and download your records until ${until}.\n\nQuestions? Reply to this email or write to ${COMPANY.email}.`,
          };
    },
  },
  referral_credit_referrer: {
    data: ReferralCreditData,
    render: (d: ReferralCreditData, language: Language): RenderedEmail => {
      const amount = dollars(d.amountCents);
      const referred = (d.referredName ?? '').replace(/[\r\n]+/g, ' ');
      return language === 'es'
        ? {
            // es: needs a native read
            subject: 'Su mes gratis está en camino',
            text: `${referred} acaba de convertirse en cliente de pago de Entrisa, así que agregamos un mes gratis (${amount}) como crédito. Stripe lo descuenta de su próxima factura.\n\nSu enlace para recomendar y cómo van sus recomendaciones, en Configuración, Recomendar una planta:\n\n${d.link}\n\n--\n${POSTAL_FOOTER.es}`,
          }
        : {
            subject: 'Your free month is on its way',
            text: `${referred} just became a paying Entrisa customer, so we added a free month (${amount}) as a credit. Stripe takes it off your next invoice.\n\nYour referral link and how your referrals are doing, in Setup, Refer a plant:\n\n${d.link}\n\n--\n${POSTAL_FOOTER.en}`,
          };
    },
  },
  referral_credit_referred: {
    data: ReferralCreditData,
    render: (d: ReferralCreditData, language: Language): RenderedEmail => {
      const amount = dollars(d.amountCents);
      return language === 'es'
        ? {
            // es: needs a native read
            subject: 'Agregamos su mes gratis',
            text: `${d.organizationName} se registró con el enlace de otro sitio de Entrisa, así que agregamos un mes gratis (${amount}) como crédito. Stripe lo descuenta de su próxima factura.\n\n--\n${POSTAL_FOOTER.es}`,
          }
        : {
            subject: 'Your free month has been added',
            text: `${d.organizationName} signed up through another Entrisa site's link, so we added a free month (${amount}) as a credit. Stripe takes it off your next invoice.\n\n--\n${POSTAL_FOOTER.en}`,
          };
    },
  },
  location_added: {
    data: LocationAddedData,
    render: (d: LocationAddedData, language: Language): RenderedEmail => {
      const place = d.locationName.replace(/[\r\n]+/g, ' ');
      return language === 'es'
        ? {
            // es: needs a native read
            subject: `${d.addedBy.replace(/[\r\n]+/g, ' ')} agregó ${place} a ${d.organizationName.replace(/[\r\n]+/g, ' ')}`,
            text: `${d.addedBy} agregó la ubicación ${d.locationName} a ${d.organizationName} en Entrisa. El sitio ahora tiene ${String(d.locations)} ubicaciones, y su plan se cobra por ubicación: Stripe ajusta el cobro por el resto de este período en su próxima factura.\n\nVea las ubicaciones y el código QR de la nueva:\n\n${d.link}\n\nSi no la quería, escríbanos respondiendo a este correo.`,
          }
        : {
            subject: `${d.addedBy.replace(/[\r\n]+/g, ' ')} added ${place} to ${d.organizationName.replace(/[\r\n]+/g, ' ')}`,
            text: `${d.addedBy} added the location ${d.locationName} to ${d.organizationName} on Entrisa. The site now has ${String(d.locations)} locations, and your plan is charged per location: Stripe adjusts the charge for the rest of this period on your next invoice.\n\nSee your locations and the new one's QR code:\n\n${d.link}\n\nIf you didn't want it, reply to this email and tell us.`,
          };
    },
  },
  // To the company's own inbox: a site took the 60-day refund (decision 0080).
  guarantee_refund_notice: {
    data: GuaranteeNoticeData,
    render: (d: z.infer<typeof GuaranteeNoticeData>, language: Language): RenderedEmail => {
      const site = d.organizationName.replace(/[\r\n]+/g, ' ');
      const amount = dollars(d.amountCents);
      const on = day(d.refundedAt, d.timeZone, language);
      return language === 'es'
        ? {
            subject: `${site} pidió el reembolso de 60 días: ${amount}`,
            text: `${d.ownerName} (${d.ownerEmail}), dueño de ${d.organizationName}, pidió el reembolso completo desde Facturación. Se reembolsaron ${amount} el ${on} y la suscripción terminó.`,
          }
        : {
            subject: `${site} took the 60-day refund: ${amount}`,
            text: `${d.ownerName} (${d.ownerEmail}), owner of ${d.organizationName}, asked for the full refund from Billing. ${amount} was refunded on ${on} and the subscription has ended.`,
          };
    },
  },
} as const;

export type TemplateName = keyof typeof TEMPLATES;

/** Each template's data checked against its own schema; a new template is a type error until listed. */
const RENDER: Record<TemplateName, (data: unknown, language: Language) => RenderedEmail> = {
  login_link: (d, l) => TEMPLATES.login_link.render(TEMPLATES.login_link.data.parse(d), l),
  welcome_link: (d, l) => TEMPLATES.welcome_link.render(TEMPLATES.welcome_link.data.parse(d), l),
  visitor_arrived: (d, l) =>
    TEMPLATES.visitor_arrived.render(TEMPLATES.visitor_arrived.data.parse(d), l),
  visitor_stopped: (d, l) =>
    TEMPLATES.visitor_stopped.render(TEMPLATES.visitor_stopped.data.parse(d), l),
  invite_link: (d, l) => TEMPLATES.invite_link.render(TEMPLATES.invite_link.data.parse(d), l),
  visitor_invite: (d, l) =>
    TEMPLATES.visitor_invite.render(TEMPLATES.visitor_invite.data.parse(d), l),
  setup_help_request: (d, l) =>
    TEMPLATES.setup_help_request.render(TEMPLATES.setup_help_request.data.parse(d), l),
  documents_expiring: (d, l) =>
    TEMPLATES.documents_expiring.render(TEMPLATES.documents_expiring.data.parse(d), l),
  certificate_expiring: (d, l) =>
    TEMPLATES.certificate_expiring.render(TEMPLATES.certificate_expiring.data.parse(d), l),
  cancel_feedback: (d, l) =>
    TEMPLATES.cancel_feedback.render(TEMPLATES.cancel_feedback.data.parse(d), l),
  feature_request: (d) => TEMPLATES.feature_request.render(TEMPLATES.feature_request.data.parse(d)),
  booking_confirmed: (d, l) =>
    TEMPLATES.booking_confirmed.render(TEMPLATES.booking_confirmed.data.parse(d), l),
  booking_requested: (d, l) =>
    TEMPLATES.booking_requested.render(TEMPLATES.booking_requested.data.parse(d), l),
  booking_canceled: (d, l) =>
    TEMPLATES.booking_canceled.render(TEMPLATES.booking_canceled.data.parse(d), l),
  booking_request_staff: (d, l) =>
    TEMPLATES.booking_request_staff.render(TEMPLATES.booking_request_staff.data.parse(d), l),
  host_alert_failed: (d, l) =>
    TEMPLATES.host_alert_failed.render(TEMPLATES.host_alert_failed.data.parse(d), l),
  weekly_summary: (d, l) =>
    TEMPLATES.weekly_summary.render(TEMPLATES.weekly_summary.data.parse(d), l),
  daily_log: (d, l) => TEMPLATES.daily_log.render(TEMPLATES.daily_log.data.parse(d), l),
  testimonial: (d, l) => TEMPLATES.testimonial.render(TEMPLATES.testimonial.data.parse(d), l),
  guarantee_refunded: (d, l) =>
    TEMPLATES.guarantee_refunded.render(TEMPLATES.guarantee_refunded.data.parse(d), l),
  guarantee_refund_notice: (d, l) =>
    TEMPLATES.guarantee_refund_notice.render(TEMPLATES.guarantee_refund_notice.data.parse(d), l),
  location_added: (d, l) =>
    TEMPLATES.location_added.render(TEMPLATES.location_added.data.parse(d), l),
  referral_credit_referrer: (d, l) =>
    TEMPLATES.referral_credit_referrer.render(TEMPLATES.referral_credit_referrer.data.parse(d), l),
  referral_credit_referred: (d, l) =>
    TEMPLATES.referral_credit_referred.render(TEMPLATES.referral_credit_referred.data.parse(d), l),
};

export function renderEmail(template: string, data: unknown, language: Language): RenderedEmail {
  if (!(template in RENDER)) throw new Error(`Unknown email template ${template}`);
  return { template, ...RENDER[template as TemplateName](data, language) };
}
