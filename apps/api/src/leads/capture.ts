// Capturing a lead at sign-up (decision 0023). Runs after the sign-up
// transaction has committed, and never makes sign-up fail.
import type { Language, SignUpRequest } from '@app/shared';
import { SMS_CONSENT, toNanpE164 } from '@app/shared/leads';
import { createHash } from 'node:crypto';
import type { Database } from '../db/database.ts';
import { badRequest } from '../http/http-error.ts';
import type { LeadsSettings } from './settings.ts';

export interface LeadContact {
  phone: string;
  consentVersion: string;
}

/**
 * The phone number and consent a sign-up may carry, checked before anything is
 * created. With phone capture off, or without the ticked box, the number is
 * discarded: it is stored nowhere.
 */
export function leadContactOf(
  request: Pick<SignUpRequest, 'phone' | 'smsConsent'>,
  settings: LeadsSettings,
): LeadContact | null {
  if (!settings.phoneCapture) return null;
  const phone = request.phone?.trim() ?? '';
  if (!request.smsConsent) return null;
  if (!phone) throw badRequest('Enter a mobile number to be texted, or uncheck the box.');
  if (request.smsConsent.textVersion !== SMS_CONSENT.version)
    throw badRequest('The texting consent wording was just updated. Please reload the page.');
  const e164 = toNanpE164(phone);
  if (!e164) throw badRequest('Enter a US or Canadian mobile number, or leave it empty.');
  return { phone: e164, consentVersion: SMS_CONSENT.version };
}

export interface NewLead {
  orgId: string;
  name: string;
  email: string;
  language: Language;
  timezone: string;
  company: string;
  contact: LeadContact | null;
}

/** sha256 of what is suppressed: the lowercased address, or the E.164 number. */
export const suppressionHash = (value: string): string =>
  createHash('sha256').update(value.trim().toLowerCase()).digest('hex');

export type CaptureResult = 'off' | 'captured' | 'already_a_lead' | 'suppressed';

/**
 * Writes the lead and schedules the instant email. One conversation per
 * person: a second site signed up with the same address does not start again.
 */
export async function captureLead(
  db: Database,
  settings: LeadsSettings,
  lead: NewLead,
  now: Date = new Date(),
): Promise<CaptureResult> {
  if (!settings.enabled) return 'off';
  const email = lead.email.trim().toLowerCase();
  return db.transaction().execute(async (tx) => {
    const created = await tx
      .insertInto('growth.leads')
      .values({
        org_id: lead.orgId,
        name: lead.name.trim(),
        email,
        language: lead.language,
        timezone: lead.timezone,
        company: lead.company.trim(),
        phone_e164: lead.contact?.phone ?? null,
        sms_consent_at: lead.contact ? now : null,
        sms_consent_version: lead.contact?.consentVersion ?? null,
        created_at: now,
      })
      .onConflict((oc) => oc.column('email').doNothing())
      .returning('id')
      .executeTakeFirst();
    if (!created) return 'already_a_lead';
    await tx
      .insertInto('growth.lead_events')
      .values({
        lead_id: created.id,
        at: now,
        type: 'lead_created',
        meta: JSON.stringify({ language: lead.language, phone: lead.contact !== null }),
      })
      .execute();

    // An address that unsubscribed before is never emailed again, whatever
    // signs up with it later.
    const suppressed = await tx
      .selectFrom('growth.suppressions')
      .select('reason')
      .where('kind', '=', 'email')
      .where('hash', '=', suppressionHash(email))
      .executeTakeFirst();
    if (suppressed) {
      await tx
        .updateTable('growth.leads')
        .set({ status: 'stopped', stop_reason: 'unsubscribed' })
        .where('id', '=', created.id)
        .execute();
      await tx
        .insertInto('growth.lead_events')
        .values({
          lead_id: created.id,
          at: now,
          type: 'stopped',
          meta: JSON.stringify({ reason: 'suppressed', was: suppressed.reason }),
        })
        .execute();
      return 'suppressed';
    }

    await tx
      .insertInto('growth.touches')
      .values({ lead_id: created.id, key: 'V1-E1', channel: 'email', due_at: now })
      .execute();
    // The one text: only with the flag on, a number, the ticked box, and a
    // number that has not said STOP before.
    if (settings.smsEnabled && lead.contact) {
      const stopped = await tx
        .selectFrom('growth.suppressions')
        .select('hash')
        .where('kind', '=', 'phone')
        .where('hash', '=', suppressionHash(lead.contact.phone))
        .executeTakeFirst();
      if (!stopped)
        await tx
          .insertInto('growth.touches')
          .values({ lead_id: created.id, key: 'V1-SMS1', channel: 'sms', due_at: now })
          .execute();
    }
    return 'captured';
  });
}
