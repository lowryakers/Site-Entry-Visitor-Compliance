// Where emails actually go. Chosen by EMAIL_TRANSPORT:
//   log       writes the message to the server log. Development and staging
//             only: it is how a sign-in link is found before email is set up.
//   postmark  sends through Postmark's API.
//   resend    sends through Resend's API.
//   memory    collects messages for tests.
import type { RenderedEmail } from './templates.ts';

export interface OutgoingEmail extends RenderedEmail {
  to: string;
  /** An HTML version, when a template has one. Emails are plain text today. */
  html?: string;
}

/** RFC 2369 and RFC 8058 (one-click): for an email someone can stop (decision 0097). */
export const listUnsubscribeHeaders = (url: string) => ({
  'List-Unsubscribe': `<${url}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
});

export interface EmailTransport {
  send(email: OutgoingEmail): Promise<void>;
}

export function logTransport(log: { info: (obj: object, msg: string) => void }): EmailTransport {
  return {
    send: (email) => {
      log.info({ email }, 'email (EMAIL_TRANSPORT=log; not delivered)');
      return Promise.resolve();
    },
  };
}

export function postmarkTransport(options: { serverToken: string; from: string }): EmailTransport {
  return {
    async send(email) {
      const res = await fetch('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-postmark-server-token': options.serverToken,
        },
        body: JSON.stringify({
          From: options.from,
          To: email.to,
          Subject: email.subject,
          TextBody: email.text,
          MessageStream: 'outbound',
          ...(email.listUnsubscribe
            ? {
                Headers: Object.entries(listUnsubscribeHeaders(email.listUnsubscribe)).map(
                  ([Name, Value]) => ({ Name, Value }),
                ),
              }
            : {}),
        }),
      });
      if (!res.ok) throw new Error(`Postmark ${res.status}: ${(await res.text()).slice(0, 300)}`);
    },
  };
}

/**
 * Resend (https://resend.com). A failed send throws with the status and
 * Resend's own message, never the request's headers, so the key cannot end up
 * in a log.
 */
export function resendTransport(
  options: { apiKey: string; from: string },
  fetchImpl: typeof fetch = fetch,
): EmailTransport {
  return {
    async send(email) {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${options.apiKey}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          from: options.from,
          to: [email.to],
          subject: email.subject,
          text: email.text,
          ...(email.html ? { html: email.html } : {}),
          ...(email.listUnsubscribe
            ? { headers: listUnsubscribeHeaders(email.listUnsubscribe) }
            : {}),
        }),
      });
      if (!res.ok) {
        const detail = (await res.text()).replaceAll(options.apiKey, '[redacted]').slice(0, 300);
        throw new Error(`Resend ${String(res.status)}: ${detail}`);
      }
    },
  };
}

export class MemoryTransport implements EmailTransport {
  readonly sent: OutgoingEmail[] = [];
  send(email: OutgoingEmail): Promise<void> {
    this.sent.push(email);
    return Promise.resolve();
  }
}
