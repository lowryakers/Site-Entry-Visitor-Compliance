// Every email the product sends, in both languages. Plain text: it reaches
// every inbox, and a sign-in link needs nothing more.
import type { Language } from '@app/shared';
import { z } from 'zod';

export interface RenderedEmail {
  subject: string;
  text: string;
  /** For an email whose point is a sign-in link: the HTML part's button and
   * the line under it, in the email's language. The text part is unchanged. */
  cta?: Cta;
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
  signIn: { en: 'Sign in to Entrisa', es: 'Entrar en Entrisa' },
  confirm: { en: 'Confirm email and sign in', es: 'Confirmar correo y entrar' },
  invite: { en: 'Accept invite', es: 'Aceptar invitación' },
} as const;
const cta = (language: Language, label: { en: string; es: string }): Cta => ({
  label: label[language],
  fallback: FALLBACK[language],
});

const LinkData = z.object({ link: z.url(), organizationName: z.string(), name: z.string() });
const InviteData = LinkData.extend({ invitedBy: z.string() });

const ExpiringData = z.object({
  organizationName: z.string(),
  documents: z.array(
    z.object({ name: z.string(), company: z.string().nullable(), expiresOn: z.iso.date() }),
  ),
});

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

const CancelFeedbackData = z.object({
  organizationName: z.string(),
  ownerName: z.string(),
  ownerEmail: z.email(),
  plan: z.enum(['monthly', 'yearly']).nullable(),
  reason: z.enum(['missing_feature', 'switching', 'other']),
  text: z.string().min(1).max(1000),
});
type CancelFeedbackData = z.infer<typeof CancelFeedbackData>;
/** The owner's reason, in the words the cancel page showed them. */
const CANCEL_REASON = {
  missing_feature: {
    en: 'It’s missing something we need',
    es: 'Le falta algo que necesitamos',
  },
  switching: { en: 'We’re switching to another tool', es: 'Cambiamos a otra herramienta' },
  other: { en: 'Something else', es: 'Otro motivo' },
} as const;
const PLAN_NAME = {
  monthly: { en: 'monthly', es: 'mensual' },
  yearly: { en: 'yearly', es: 'anual' },
} as const;

const who = (d: ArrivalData) => (d.company ? `${d.visitorName} (${d.company})` : d.visitorName);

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
  visitor_arrived: {
    data: ArrivalData,
    render: (d: ArrivalData, language: Language): RenderedEmail => {
      const notes = d.notes.length ? `\n\n${d.notes.join('\n')}` : '';
      return language === 'es'
        ? {
            subject: `${who(d)} llegó a ${d.locationName} para verle`,
            text: `Hola ${d.hostName}:\n\n${who(d)}, ${d.visitorType.toLowerCase()}, se registró en ${d.locationName} a las ${d.at} y viene a verle.${notes}`,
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
            text: `Hola ${d.hostName}:\n\n${who(d)} vino a verle a ${d.locationName}, pero el registro del sitio no le permitió entrar (${d.at}). Puede estar esperando en la entrada.`,
          }
        : {
            subject: `${who(d)} could not sign in at ${d.locationName}`,
            text: `Hi ${d.hostName},\n\n${who(d)} came to see you at ${d.locationName}, but the site's sign-in did not let them in (${d.at}). They may be waiting at the entrance.`,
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
  documents_expiring: (d, l) =>
    TEMPLATES.documents_expiring.render(TEMPLATES.documents_expiring.data.parse(d), l),
  cancel_feedback: (d, l) =>
    TEMPLATES.cancel_feedback.render(TEMPLATES.cancel_feedback.data.parse(d), l),
};

export function renderEmail(template: string, data: unknown, language: Language): RenderedEmail {
  if (!(template in RENDER)) throw new Error(`Unknown email template ${template}`);
  return RENDER[template as TemplateName](data, language);
}
