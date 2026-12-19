// What a chat alert says (decision 0113). An allowlist, like the webhook's
// PAYLOAD_KEYS (decision 0077): the message is built here, field by field,
// from the host alert email's data, and nothing else can reach it. It says
// what the host's email says, in the host's language: who arrived, their
// company and type, the site, the time in the site's time, and the same
// certificate notes; or, for someone stopped, the same safe sentence as the
// email, never why. Never a screening answer or question (decisions 0021,
// 0091), a signature, a document's file, or the visitor's phone or email.
//
// Everything that comes from a person (the visitor's name and company, and
// the site's own names) is escaped for each service, so it can never become
// a link, a mention or formatting there.
import type { ChatService, Language } from '@app/shared';
import { z } from 'zod';

/** Every field of the email's data a chat message may use. A field not here never leaves. */
export const CHAT_FIELDS = [
  'locationName',
  'hostName',
  'visitorName',
  'company',
  'visitorType',
  'at',
  'notes',
] as const;

const AlertFields = z.object({
  locationName: z.string(),
  hostName: z.string(),
  visitorName: z.string(),
  company: z.string().nullable(),
  visitorType: z.string(),
  at: z.string(),
  notes: z.array(z.string()),
});
export type AlertFields = z.infer<typeof AlertFields>;

export type ChatMessage =
  | { kind: 'arrived' | 'stopped'; language: Language; fields: AlertFields }
  | { kind: 'test'; language: Language; organizationName: string };

/**
 * The message for a host alert email, from its data: only the allowlisted
 * fields are read (zod drops the rest). Null when the data is not there.
 */
export function alertMessage(
  template: string,
  language: Language,
  data: unknown,
): ChatMessage | null {
  const kind =
    template === 'visitor_arrived' ? 'arrived' : template === 'visitor_stopped' ? 'stopped' : null;
  if (!kind) return null;
  const parsed = AlertFields.safeParse(data);
  if (!parsed.success) return null;
  const picked = Object.fromEntries(
    CHAT_FIELDS.map((k) => [k, parsed.data[k]]),
  ) as unknown as AlertFields;
  return { kind, language, fields: picked };
}

/** Person-typed text in one line: control characters and line breaks become spaces. */
const oneLine = (s: string) => s.replace(/[\p{Cc}\u2028\u2029]+/gu, ' ').trim();

/**
 * Nothing in a name can be a link or an address: a dot between letters is a
 * one-dot leader, an @ a full-width one. They read the same.
 */
const unlink = (s: string) => s.replace(/(?<=\w)\.(?=\w)/g, '\u2024').replace(/@/g, '\uff20');

/** Each service's escaping, for text that came from a person. */
const ESCAPE: Record<ChatService, (s: string) => string> = {
  // Slack mrkdwn's three, and the message is sent with mrkdwn off.
  slack: (s) =>
    unlink(oneLine(s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'),
  // Adaptive Card markdown: its marks become their full-width look-alikes.
  teams: (s) => unlink(oneLine(s)).replace(/[*_~`[\]()<>#]/g, fullWidth),
  // Google Chat: its formatting marks and the <...> of links and mentions.
  google_chat: (s) => unlink(oneLine(s)).replace(/[*_~`<>]/g, fullWidth),
};

function fullWidth(c: string): string {
  return String.fromCharCode(c.charCodeAt(0) + 0xfee0);
}

/** The message's lines, with every person-typed part escaped for the service. */
export function messageLines(service: ChatService, m: ChatMessage): string[] {
  const e = ESCAPE[service];
  if (m.kind === 'test')
    return [
      m.language === 'es'
        ? `Mensaje de prueba de Entrisa: los avisos a anfitriones de ${e(m.organizationName)} aparecerán aquí.`
        : `Entrisa test message: host alerts for ${e(m.organizationName)} will show up here.`,
    ];
  const d = m.fields;
  const who = d.company ? `${e(d.visitorName)} (${e(d.company)})` : e(d.visitorName);
  const site = e(d.locationName);
  const host = e(d.hostName);
  const at = e(d.at);
  if (m.kind === 'stopped')
    return [
      m.language === 'es'
        ? `${who} vino a ${site} para reunirse con ${host}, pero el registro del sitio no le permitió entrar (${at}). Puede estar esperando en la entrada.`
        : `${who} came to see ${host} at ${site}, but the site's sign-in did not let them in (${at}). They may be waiting at the entrance.`,
    ];
  const type = e(d.visitorType.toLowerCase());
  return [
    m.language === 'es'
      ? `${who}, ${type}, se registró en ${site} a las ${at} y está aquí para reunirse con ${host}.`
      : `${who}, ${type}, signed in at ${site} at ${at} and is here to see ${host}.`,
    ...d.notes.map(e),
  ];
}

/** The request body each service expects. */
export function messageBody(service: ChatService, m: ChatMessage): string {
  const lines = messageLines(service, m);
  switch (service) {
    case 'slack':
      return JSON.stringify({
        text: lines.join('\n'),
        mrkdwn: false,
        unfurl_links: false,
        unfurl_media: false,
      });
    case 'google_chat':
      return JSON.stringify({ text: lines.join('\n') });
    case 'teams':
      // What the Teams Workflows template "Post to a channel when a webhook
      // request is received" takes: a message with one Adaptive Card.
      return JSON.stringify({
        type: 'message',
        attachments: [
          {
            contentType: 'application/vnd.microsoft.card.adaptive',
            contentUrl: null,
            content: {
              $schema: 'http://adaptivecards.io/schemas/adaptive-card.json',
              type: 'AdaptiveCard',
              version: '1.4',
              body: lines.map((text, i) => ({
                type: 'TextBlock',
                text,
                wrap: true,
                ...(i === 0 ? { weight: 'Bolder' } : {}),
              })),
            },
          },
        ],
      });
  }
}
