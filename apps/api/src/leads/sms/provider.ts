// Where the one text goes (decision 0023): log (dry run, the default),
// memory (tests) or Twilio. With fetch and node:crypto only.
import { createHmac, timingSafeEqual } from 'node:crypto';

export interface SmsMessage {
  /** E.164. */
  to: string;
  body: string;
  /** One per lead and touch. Sending is claimed once per touch; this names it. */
  idempotencyKey: string;
}

export interface InboundRequest {
  /** The full URL the provider called, as it signed it. */
  url: string;
  headers: Record<string, string | string[] | undefined>;
  /** The form fields posted. */
  params: Record<string, string>;
}

export interface InboundSms {
  from: string;
  body: string;
}

export interface SmsProvider {
  readonly dryRun: boolean;
  send(message: SmsMessage): Promise<void>;
  /** The message, if the provider really sent it; null if the signature fails. */
  verifyInbound(request: InboundRequest): InboundSms | null;
}

/** Dry run: nothing leaves, and the number is never logged. */
export function logSmsProvider(log: { info: (obj: object, msg: string) => void }): SmsProvider {
  return {
    dryRun: true,
    send(message) {
      log.info(
        { characters: message.body.length, key: message.idempotencyKey },
        'lead text (dry run: nothing sent)',
      );
      return Promise.resolve();
    },
    verifyInbound: () => null,
  };
}

/** For tests: keeps what was sent; an inbound message is signed with the test signature. */
export class MemorySmsProvider implements SmsProvider {
  readonly dryRun = false;
  readonly sent: SmsMessage[] = [];
  static readonly SIGNATURE = 'memory-signature';
  send(message: SmsMessage): Promise<void> {
    this.sent.push(message);
    return Promise.resolve();
  }
  verifyInbound(request: InboundRequest): InboundSms | null {
    if (request.headers['x-test-signature'] !== MemorySmsProvider.SIGNATURE) return null;
    return { from: request.params.From ?? '', body: request.params.Body ?? '' };
  }
}

/**
 * Twilio's request signature: base64 HMAC-SHA1, keyed with the auth token,
 * of the full URL followed by each POST parameter's name and value, sorted by
 * name (https://www.twilio.com/docs/usage/security#validating-requests).
 */
export function twilioSignature(authToken: string, url: string, params: Record<string, string>) {
  const data = Object.keys(params)
    .sort()
    .reduce((acc, key) => acc + key + (params[key] ?? ''), url);
  return createHmac('sha1', authToken).update(data, 'utf8').digest('base64');
}

export function twilioSmsProvider(
  options: { accountSid: string; authToken: string; messagingServiceSid: string },
  fetchImpl: typeof fetch = fetch,
): SmsProvider {
  return {
    dryRun: false,
    async send(message) {
      const res = await fetchImpl(
        `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(options.accountSid)}/Messages.json`,
        {
          method: 'POST',
          headers: {
            authorization: `Basic ${Buffer.from(`${options.accountSid}:${options.authToken}`).toString('base64')}`,
            'content-type': 'application/x-www-form-urlencoded',
          },
          body: new URLSearchParams({
            To: message.to,
            MessagingServiceSid: options.messagingServiceSid,
            Body: message.body,
          }).toString(),
        },
      );
      if (!res.ok) {
        const detail = (await res.text())
          .replaceAll(options.authToken, '[redacted]')
          .replaceAll(message.to, '[number]')
          .slice(0, 300);
        throw new Error(`Twilio ${String(res.status)}: ${detail}`);
      }
    },
    verifyInbound(request) {
      const given = request.headers['x-twilio-signature'];
      if (typeof given !== 'string') return null;
      const expected = Buffer.from(twilioSignature(options.authToken, request.url, request.params));
      const actual = Buffer.from(given);
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
      return { from: request.params.From ?? '', body: request.params.Body ?? '' };
    },
  };
}
