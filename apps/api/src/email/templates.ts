// Every email the product sends, in both languages. Plain text: it reaches
// every inbox, and a sign-in link needs nothing more.
import type { Language } from '@app/shared';
import { z } from 'zod';

export interface RenderedEmail {
  subject: string;
  text: string;
}

const LinkData = z.object({ link: z.url(), organizationName: z.string(), name: z.string() });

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
} as const;

export type TemplateName = keyof typeof TEMPLATES;

export function renderEmail(template: string, data: unknown, language: Language): RenderedEmail {
  if (!(template in TEMPLATES)) throw new Error(`Unknown email template ${template}`);
  const t = TEMPLATES[template as TemplateName];
  return t.render(t.data.parse(data), language);
}
