// Texts back to Lowry's number (decision 0023). STOP and its kin suppress the
// number for good; HELP gets a short answer, unless the provider gives one
// itself; anything else is only recorded. No bot answers.
import type { Database } from '../../db/database.ts';
import { suppressionHash } from '../capture.ts';
import { recordEvent } from '../scheduler.ts';
import { SMS_HELP } from './copy.ts';
import type { InboundSms } from './provider.ts';

const STOP_WORDS = new Set(['STOP', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT']);
const STOP_PHRASES =
  /\b(stop (texting|messaging|sending)|don'?t text|do not text|no more (texts|messages)|remove me|opt[ -]?out|no me (escriba|env[ií]e))\b/i;

export const isStop = (body: string): boolean => {
  const word = body
    .trim()
    .replace(/[.!]+$/, '')
    .toUpperCase();
  return STOP_WORDS.has(word) || STOP_PHRASES.test(body);
};
export const isHelp = (body: string): boolean =>
  ['HELP', 'INFO', 'AYUDA'].includes(
    body
      .trim()
      .replace(/[.!?]+$/, '')
      .toUpperCase(),
  );

export type InboundSmsOutcome =
  { kind: 'stopped' } | { kind: 'help'; reply: string | null } | { kind: 'recorded' };

export async function receiveSms(
  db: Database,
  message: InboundSms,
  now: Date,
  options: { providerHandlesKeywords: boolean },
): Promise<InboundSmsOutcome> {
  const lead = await db
    .selectFrom('growth.leads')
    .select(['id', 'language'])
    .where('phone_e164', '=', message.from)
    .executeTakeFirst();

  if (isStop(message.body)) {
    await db
      .insertInto('growth.suppressions')
      .values({ kind: 'phone', hash: suppressionHash(message.from), reason: 'sms_stop', at: now })
      .onConflict((oc) => oc.columns(['kind', 'hash']).doNothing())
      .execute();
    if (lead) {
      await db
        .updateTable('growth.touches')
        .set({ status: 'canceled', skip_reason: 'sms_stop' })
        .where('lead_id', '=', lead.id)
        .where('channel', '=', 'sms')
        .where('status', 'in', ['pending', 'claimed'])
        .execute();
      await recordEvent(db, { leadId: lead.id, type: 'unsubscribed', at: now, channel: 'sms' });
    }
    return { kind: 'stopped' };
  }

  if (isHelp(message.body))
    return {
      kind: 'help',
      reply: options.providerHandlesKeywords
        ? null
        : SMS_HELP[lead?.language === 'es' ? 'es' : 'en'],
    };

  // A person answering: Lowry reads it in the provider's inbox. Only the fact
  // and its length are kept here, never the words.
  if (lead)
    await recordEvent(db, {
      leadId: lead.id,
      type: 'replied',
      at: now,
      channel: 'sms',
      meta: { characters: message.body.length },
    });
  return { kind: 'recorded' };
}
