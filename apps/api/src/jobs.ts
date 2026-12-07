// Background work inside the API process: sending queued email, closing
// visits nobody signed out of, and reminding sites of expiring documents. All
// are safe to run on several instances at once (claims are row-locked; closing
// a closed visit is a no-op; reminders take a lock and are sent once).
import { sql } from 'kysely';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from './db/database.ts';
import { dispatchDueEmails, sqlOutbox } from './email/dispatcher.ts';
import type { EmailTransport } from './email/transport.ts';

/** How far ahead the site is told a visitor's document is about to expire (decision 0016). */
export const DOCUMENT_REMINDER_DAYS = 14;

export interface Jobs {
  /** Send queued email now, rather than at the next tick. */
  kickEmail: () => void;
  stop: () => void;
}

export function startJobs(db: Database, transport: EmailTransport, log: FastifyBaseLogger): Jobs {
  const outbox = sqlOutbox(db);
  // A kick that arrives mid-run is remembered, so email queued during a send
  // is not left for the next tick.
  const state = { sending: false, again: false };
  const sendEmail = async () => {
    if (state.sending) {
      state.again = true;
      return;
    }
    state.sending = true;
    try {
      do {
        state.again = false;
        await dispatchDueEmails(outbox, transport, log);
      } while (state.again as boolean);
    } catch (err) {
      log.error({ err }, 'email dispatch failed');
    } finally {
      state.sending = false;
    }
  };
  const closeStale = async () => {
    try {
      const r = await sql<{ closed: number }>`SELECT app.close_stale_visits() AS closed`.execute(
        db,
      );
      const closed = r.rows[0]?.closed ?? 0;
      if (closed) log.info({ closed }, 'closed stale visits automatically');
    } catch (err) {
      log.error({ err }, 'closing stale visits failed');
    }
  };
  const remindDocuments = async () => {
    try {
      const r = await sql<{
        reminded: number;
      }>`SELECT app.queue_document_reminders(${DOCUMENT_REMINDER_DAYS}) AS reminded`.execute(db);
      const reminded = r.rows[0]?.reminded ?? 0;
      if (reminded) {
        log.info({ reminded }, 'queued reminders for expiring documents');
        void sendEmail();
      }
    } catch (err) {
      log.error({ err }, 'queueing document reminders failed');
    }
  };
  const timers = [
    setInterval(() => void sendEmail(), 15_000),
    setInterval(() => void closeStale(), 5 * 60_000),
    setInterval(() => void remindDocuments(), 60 * 60_000),
  ];
  void closeStale();
  void remindDocuments();
  return {
    kickEmail: () => void sendEmail(),
    stop: () => {
      timers.forEach(clearInterval);
    },
  };
}
