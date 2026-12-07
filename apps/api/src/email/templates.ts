// Every email the product sends, in both languages. Plain text: it reaches
// every inbox, and a sign-in link needs nothing more.
import type { Language } from '@app/shared';
import { z } from 'zod';

export interface RenderedEmail {
  subject: string;
  text: string;
}

const LinkData = z.object({ link: z.url(), organizationName: z.string(), name: z.string() });

const ExpiringData = z.object({
  organizationName: z.string(),
  documents: z.array(
    z.object({ name: z.string(), company: z.string().nullable(), expiresOn: z.iso.date() }),
  ),
});

export const TEMPLATES = {
  login_link: {
    data: LinkData,
    render: (d: z.infer<typeof LinkData>, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            subject: `Su enlace para entrar a ${d.organizationName}`,
            text: `Hola ${d.name}:\n\nUse este enlace para entrar a ${d.organizationName}. Funciona una sola vez y vence en 15 minutos.\n\n${d.link}\n\nSi usted no lo pidió, puede ignorar este correo.`,
          }
        : {
            subject: `Your sign-in link for ${d.organizationName}`,
            text: `Hi ${d.name},\n\nUse this link to sign in to ${d.organizationName}. It works once and expires in 15 minutes.\n\n${d.link}\n\nIf you didn't ask for it, you can ignore this email.`,
          },
  },
  welcome_link: {
    data: LinkData,
    render: (d: z.infer<typeof LinkData>, language: Language): RenderedEmail =>
      language === 'es'
        ? {
            subject: `Bienvenido: confirme su correo para ${d.organizationName}`,
            text: `Hola ${d.name}:\n\nSu sitio ${d.organizationName} está listo. Use este enlace para confirmar su correo y entrar. Funciona una sola vez y vence en 15 minutos.\n\n${d.link}`,
          }
        : {
            subject: `Welcome: confirm your email for ${d.organizationName}`,
            text: `Hi ${d.name},\n\nYour site ${d.organizationName} is ready. Use this link to confirm your email and sign in. It works once and expires in 15 minutes.\n\n${d.link}`,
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
} as const;

export type TemplateName = keyof typeof TEMPLATES;

/** Each template's data checked against its own schema; a new template is a type error until listed. */
const RENDER: Record<TemplateName, (data: unknown, language: Language) => RenderedEmail> = {
  login_link: (d, l) => TEMPLATES.login_link.render(TEMPLATES.login_link.data.parse(d), l),
  welcome_link: (d, l) => TEMPLATES.welcome_link.render(TEMPLATES.welcome_link.data.parse(d), l),
  documents_expiring: (d, l) =>
    TEMPLATES.documents_expiring.render(TEMPLATES.documents_expiring.data.parse(d), l),
};

export function renderEmail(template: string, data: unknown, language: Language): RenderedEmail {
  if (!(template in RENDER)) throw new Error(`Unknown email template ${template}`);
  return RENDER[template as TemplateName](data, language);
}
