// Unsubscribing from follow-up email (decision 0023). The link carries a
// signed hash of the address: not the lead's id, not the address. It works
// after the lead's personal data is gone, because what it records is the
// suppression hash, which is kept.
import { createHmac, timingSafeEqual } from 'node:crypto';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { suppressionHash } from './capture.ts';
import { recordEvent, stopLead } from './scheduler.ts';

const b64url = (b: Buffer) => b.toString('base64url');
const mac = (secret: string, hash: string) =>
  createHmac('sha256', secret).update(`unsubscribe:${hash}`).digest().subarray(0, 18);

export function unsubscribeToken(secret: string, email: string): string {
  const hash = suppressionHash(email);
  return `${b64url(Buffer.from(hash, 'hex'))}.${b64url(mac(secret, hash))}`;
}

/** The address hash a token was made for, or null if it was not made by us. */
export function verifyUnsubscribeToken(secret: string, token: string): string | null {
  const [hashPart, sigPart, ...rest] = token.split('.');
  if (!hashPart || !sigPart || rest.length) return null;
  const hashBytes = Buffer.from(hashPart, 'base64url');
  const sig = Buffer.from(sigPart, 'base64url');
  if (hashBytes.length !== 32 || sig.length !== 18) return null;
  const hash = hashBytes.toString('hex');
  return timingSafeEqual(sig, mac(secret, hash)) ? hash : null;
}

/**
 * Records the unsubscribe: the address is never emailed again, and the
 * lead's pending follow-ups (and any being sent) are cancelled. Idempotent.
 */
export async function unsubscribe(db: Database, hash: string, now: Date): Promise<void> {
  await db
    .insertInto('growth.suppressions')
    .values({ kind: 'email', hash, reason: 'unsubscribed', at: now })
    .onConflict((oc) => oc.columns(['kind', 'hash']).doNothing())
    .execute();
  const lead = await db
    .selectFrom('growth.leads')
    .select(['id', 'status'])
    .where(sql<boolean>`encode(sha256(convert_to(email, 'UTF8')), 'hex') = ${hash}`)
    .executeTakeFirst();
  if (!lead) return;
  if (lead.status === 'active')
    await recordEvent(db, { leadId: lead.id, type: 'unsubscribed', at: now, channel: 'email' });
  await stopLead(db, lead.id, 'unsubscribed', now);
}
