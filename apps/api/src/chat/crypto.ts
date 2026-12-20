// A chat address at rest (decision 0113). Whoever holds a Slack, Teams or
// Google Chat webhook address can post to that channel, so it is a secret:
// stored encrypted with AES-256-GCM under CHAT_ALERTS_KEY (its own key, not
// WEBHOOK_SECRET_KEY), bound to its site and connection (the additional
// data), so a database copy alone never yields an address and a ciphertext
// moved to another row does not decrypt.
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

export interface Bound {
  orgId: string;
  connectionId: string;
}

const aad = (b: Bound) => Buffer.from(`entrisa-chat:v1:${b.orgId}:${b.connectionId}`, 'utf8');

export function encryptChatUrl(key: Buffer, url: string, bound: Bound): string {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(aad(bound));
  const sealed = Buffer.concat([cipher.update(url, 'utf8'), cipher.final()]);
  return ['v1', iv, cipher.getAuthTag(), sealed]
    .map((p) => (typeof p === 'string' ? p : p.toString('base64url')))
    .join('.');
}

/** The address back, or an error if the key, the row or the text is wrong. */
export function decryptChatUrl(key: Buffer, stored: string, bound: Bound): string {
  const [version, iv, tag, sealed] = stored.split('.');
  if (version !== 'v1' || !iv || !tag || !sealed) throw new Error('unreadable chat address');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(iv, 'base64url'));
  decipher.setAAD(aad(bound));
  decipher.setAuthTag(Buffer.from(tag, 'base64url'));
  return Buffer.concat([
    decipher.update(Buffer.from(sealed, 'base64url')),
    decipher.final(),
  ]).toString('utf8');
}
