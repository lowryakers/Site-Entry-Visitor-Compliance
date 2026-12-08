// The follow-up email path (decision 0023), kept apart from transactional
// email (src/email/): its own transport type, sender identity, Reply-To and
// unsubscribe headers. Sign-in links never go this way, and follow-ups never
// go the other way; a test checks both.

export interface LeadEmail {
  to: string;
  subject: string;
  text: string;
  /** One-click unsubscribe (RFC 8058), also in the footer. */
  unsubscribeUrl: string;
}

export interface LeadEmailTransport {
  /** True when nothing leaves the server. */
  readonly dryRun: boolean;
  send(email: LeadEmail): Promise<void>;
}

export interface LeadIdentity {
  /** e.g. "Lowry at Entrisa <hello@entrisa.com>" */
  from: string;
  /** Where replies go: an address Lowry reads. */
  replyTo: string;
}

const unsubscribeHeaders = (url: string) => ({
  'List-Unsubscribe': `<${url}>`,
  'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
});

/** Dry run: nothing leaves. Logs which email would go, never the address or body. */
export function logLeadTransport(log: {
  info: (obj: object, msg: string) => void;
}): LeadEmailTransport {
  return {
    dryRun: true,
    send(email) {
      log.info(
        { subject: email.subject, characters: email.text.length },
        'lead email (dry run: nothing sent)',
      );
      return Promise.resolve();
    },
  };
}

/** Resend: /emails with reply_to and the unsubscribe headers. No Broadcasts. */
export function resendLeadTransport(
  options: LeadIdentity & { apiKey: string },
  fetchImpl: typeof fetch = fetch,
): LeadEmailTransport {
  return {
    dryRun: false,
    async send(email) {
      const res = await fetchImpl('https://api.resend.com/emails', {
        method: 'POST',
        headers: { authorization: `Bearer ${options.apiKey}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          from: options.from,
          to: [email.to],
          reply_to: options.replyTo,
          subject: email.subject,
          text: email.text,
          headers: unsubscribeHeaders(email.unsubscribeUrl),
        }),
      });
      if (!res.ok) {
        const detail = (await res.text()).replaceAll(options.apiKey, '[redacted]').slice(0, 300);
        throw new Error(`Resend ${String(res.status)}: ${detail}`);
      }
    },
  };
}

/** Postmark: a Broadcast message stream, with ReplyTo and the unsubscribe headers. */
export function postmarkLeadTransport(
  options: LeadIdentity & { serverToken: string; stream: string },
  fetchImpl: typeof fetch = fetch,
): LeadEmailTransport {
  return {
    dryRun: false,
    async send(email) {
      const res = await fetchImpl('https://api.postmarkapp.com/email', {
        method: 'POST',
        headers: {
          accept: 'application/json',
          'content-type': 'application/json',
          'x-postmark-server-token': options.serverToken,
        },
        body: JSON.stringify({
          From: options.from,
          To: email.to,
          ReplyTo: options.replyTo,
          Subject: email.subject,
          TextBody: email.text,
          MessageStream: options.stream,
          Headers: Object.entries(unsubscribeHeaders(email.unsubscribeUrl)).map(
            ([Name, Value]) => ({ Name, Value }),
          ),
        }),
      });
      if (!res.ok) {
        const detail = (await res.text())
          .replaceAll(options.serverToken, '[redacted]')
          .slice(0, 300);
        throw new Error(`Postmark ${String(res.status)}: ${detail}`);
      }
    },
  };
}

/** "Name <address>" or "address" → the address. */
export const addressOf = (mailbox: string): string =>
  (/<([^>]+)>/.exec(mailbox)?.[1] ?? mailbox).trim();
