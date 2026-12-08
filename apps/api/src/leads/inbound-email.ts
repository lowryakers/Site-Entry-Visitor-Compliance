// A reply to a follow-up stops the follow-ups (decision 0023). Lowry answers
// replies himself; this only notices them. It needs the Reply-To address's
// mail host to forward a short JSON description of each incoming message to
// POST /api/leads/email/inbound/:secret (docs/leads-setup.md). Without that,
// stopping on reply is simply not available; unsubscribe and paying still
// stop everything.
import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { addressOf } from './email-transport.ts';
import { recordEvent, stopLead } from './scheduler.ts';

/** What the forwarder sends: the sender, the subject and the headers. Never the body. */
export const InboundEmail = z.object({
  from: z.string().min(3).max(320),
  subject: z.string().max(998).default(''),
  headers: z.record(z.string(), z.string().max(998)).default({}),
});
export type InboundEmail = z.infer<typeof InboundEmail>;

export const secretMatches = (expected: string | null, given: string): boolean => {
  if (!expected) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(given);
  return a.length === b.length && timingSafeEqual(a, b);
};

/** Out-of-office and other machine replies are not a person answering. */
export function isAutoReply(message: InboundEmail): boolean {
  const header = (name: string) =>
    Object.entries(message.headers)
      .find(([k]) => k.toLowerCase() === name)?.[1]
      ?.trim();
  const autoSubmitted = header('auto-submitted');
  if (autoSubmitted && autoSubmitted.toLowerCase() !== 'no') return true;
  if (header('x-autoreply') !== undefined || header('x-autorespond') !== undefined) return true;
  return /^\s*(automatic reply|auto(matic)?[- ]?reply|out of office|respuesta autom[aá]tica|fuera de la oficina)/i.test(
    message.subject,
  );
}

export type InboundOutcome = 'auto_reply' | 'not_a_lead' | 'replied';

export async function receiveReply(
  db: Database,
  message: InboundEmail,
  now: Date,
): Promise<InboundOutcome> {
  if (isAutoReply(message)) return 'auto_reply';
  const lead = await db
    .selectFrom('growth.leads')
    .select(['id', 'replied_at'])
    .where('email', '=', addressOf(message.from).toLowerCase())
    .executeTakeFirst();
  if (!lead) return 'not_a_lead';
  if (!lead.replied_at)
    await db
      .updateTable('growth.leads')
      .set({ replied_at: now })
      .where('id', '=', lead.id)
      .execute();
  // A short subject snippet only: the reply itself is never stored.
  await recordEvent(db, {
    leadId: lead.id,
    type: 'replied',
    at: now,
    channel: 'email',
    meta: { subject: message.subject.slice(0, 60) },
  });
  await stopLead(db, lead.id, 'replied', now);
  return 'replied';
}
