// The webhook's secret and signature (decision 0069).
//
// Signature: Entrisa-Signature: t=<unix seconds>,v1=<hex>, where <hex> is
// HMAC-SHA256, keyed with the secret exactly as shown in Setup (its UTF-8
// bytes, "whsec_" included), of "<t>.<raw body>". The time is signed with the
// body, so a captured delivery cannot be replayed later: a receiver refuses a
// t more than 5 minutes from its own clock.
//
// The secret is stored encrypted with AES-256-GCM under WEBHOOK_SECRET_KEY,
// which lives in the server's environment and nowhere else, bound to its site and endpoint
// (the additional data), so a database copy alone never yields a secret and a
// ciphertext moved to another row does not decrypt.
import {
  createCipheriv,
  createDecipheriv,
  createHmac,
  randomBytes,
  timingSafeEqual,
} from 'node:crypto';

/** How far a receiver should let the signed time drift from its own clock. */
export const SIGNATURE_TOLERANCE_SECONDS = 300;

export function newWebhookSecret(): string {
  return `whsec_${randomBytes(32).toString('base64url')}`;
}

const aad = (orgId: string, endpointId: string) =>
  Buffer.from(`entrisa-webhook:v1:${orgId}:${endpointId}`, 'utf8');

export function encryptSecret(
  key: Buffer,
  secret: string,
  bound: { orgId: string; endpointId: string },
): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(bound.orgId, bound.endpointId));
  const sealed = Buffer.concat([cipher.update(secret, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), sealed]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

/** The secret back, or an error if the key, the row or the text is wrong. */
export function decryptSecret(
  key: Buffer,
  stored: string,
  bound: { orgId: string; endpointId: string },
): string {
  const [version, iv, tag, sealed] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !sealed) throw new Error('unreadable webhook secret');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(aad(bound.orgId, bound.endpointId));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(sealed, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}

const hmac = (secret: string, t: number, body: string) =>
  createHmac('sha256', Buffer.from(secret, 'utf8')).update(`${t}.${body}`, 'utf8').digest('hex');

/** The Entrisa-Signature header for this body at this time. */
export function signatureHeader(secret: string, body: string, now: Date): string {
  const t = Math.floor(now.getTime() / 1000);
  return `t=${t},v1=${hmac(secret, t, body)}`;
}

/**
 * What a receiver does, written once: the documented check, used by the
 * tests as the receiver. True for the right secret, the exact body, and
 * a time within the tolerance.
 */
export function verifySignature(
  secret: string,
  body: string,
  header: string,
  now: Date,
  toleranceSeconds = SIGNATURE_TOLERANCE_SECONDS,
): boolean {
  const parts = new Map(
    header.split(',').map((p) => {
      const i = p.indexOf('=');
      return [p.slice(0, i).trim(), p.slice(i + 1).trim()] as const;
    }),
  );
  const t = Number(parts.get('t'));
  const given = parts.get('v1') ?? '';
  if (!Number.isInteger(t) || !/^[0-9a-f]{64}$/.test(given)) return false;
  if (Math.abs(Math.floor(now.getTime() / 1000) - t) > toleranceSeconds) return false;
  return timingSafeEqual(Buffer.from(hmac(secret, t, body), 'hex'), Buffer.from(given, 'hex'));
}

/** WEBHOOK_SECRET_KEY: 32 bytes, base64. */
export function parseWebhookKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('WEBHOOK_SECRET_KEY must be 32 bytes, base64-encoded');
  return key;
}
