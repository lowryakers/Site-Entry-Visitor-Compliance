// Sends what is in the outbox. Called right after a request writes an email
// (so a sign-in link arrives in seconds) and on a timer (so a failure is
// retried with backoff). Claiming is row-locked, so overlapping runs are safe.
import type { Language } from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { renderEmail } from './templates.ts';
import type { EmailTransport } from './transport.ts';

export interface QueuedEmail {
  id: string;
  to_address: string;
  template: string;
  language: Language;
  data: unknown;
  /** The made-up demo site's (decision 0049): never sent. */
  demo?: boolean;
}

export interface Outbox {
  claim(limit: number): Promise<QueuedEmail[]>;
  finish(id: string, error: string | null): Promise<void>;
}

/** The outbox table, through its two cross-tenant functions. */
export function sqlOutbox(db: Database): Outbox {
  return {
    claim: async (limit) =>
      (
        await sql<QueuedEmail>`
          SELECT id, to_address, template, language, data,
                 org_id IS NOT NULL AND app.is_demo_organization(org_id) AS demo
            FROM app.claim_outbound_emails(${limit})`.execute(db)
      ).rows,
    finish: async (id, error) => {
      await sql`SELECT app.finish_outbound_email(${id}, ${error})`.execute(db);
    },
  };
}

export async function dispatchDueEmails(
  outbox: Outbox,
  transport: EmailTransport,
  log: { error: (obj: object, msg: string) => void },
  batch = 20,
): Promise<number> {
  const due = await outbox.claim(batch);
  for (const email of due) {
    let error: string | null = null;
    // The demo never sends (decision 0049). The outbox drops its rows and the
    // claim skips them; this is the last of the three locks.
    if (email.demo) {
      log.error({ emailId: email.id }, 'demo email refused; never sent');
      await outbox.finish(email.id, 'demo site: never sent');
      continue;
    }
    try {
      await transport.send({
        to: email.to_address,
        ...renderEmail(email.template, email.data, email.language),
      });
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      log.error({ err, emailId: email.id }, 'email send failed; will retry');
    }
    await outbox.finish(email.id, error);
  }
  return due.length;
}
