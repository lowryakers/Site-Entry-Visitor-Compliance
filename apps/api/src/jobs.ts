// Background work inside the API process: sending queued email and webhooks,
// closing visits nobody signed out of, and reminding sites of expiring documents. All
// are safe to run on several instances at once (claims are row-locked; closing
// a closed visit is a no-op; reminders take a lock and are sent once).
import { sql } from 'kysely';
import type { FastifyBaseLogger } from 'fastify';
import type { Database } from './db/database.ts';
import { queueContractorCertificateEmails } from './domain/certificate-links.ts';
import { queueStaffEmails } from './domain/staff-emails.ts';
import { dispatchDueEmails, sqlOutbox } from './email/dispatcher.ts';
import type { EmailTransport } from './email/transport.ts';
import { startLeadJobs, type LeadJobDeps } from './leads/scheduler.ts';
import { nightlySweep, processDeletions, verifyPendingUploads } from './storage/jobs.ts';
import type { Storage } from './storage/index.ts';
import { dispatchDueWebhooks } from './webhooks/deliveries.ts';
import { dispatchDueChat } from './chat/deliveries.ts';
import type { ChatSettings } from './chat/settings.ts';
import type { BillingProvider } from './billing/provider.ts';
import { retryReferrals } from './billing/referrals.ts';
import type { WebhookSettings } from './webhooks/sender.ts';

/** How far ahead the site is told a visitor's document is about to expire (decision 0016). */
export const DOCUMENT_REMINDER_DAYS = 14;

export interface Jobs {
  /** Send queued email now, rather than at the next tick. */
  kickEmail: () => void;
  /** Send a lead's due follow-up now (after a sign-up), rather than at the next tick. */
  kickLeads: () => void;
  /** Send a chat test message now (after Setup asked for one), rather than at the next tick. */
  kickChat: () => void;
  stop: () => void;
}

export function startJobs(
  db: Database,
  transport: EmailTransport,
  log: FastifyBaseLogger,
  options: {
    billingEnabled: boolean;
    /** Where links in staff emails point (decision 0085). */
    publicUrl: string;
    leads?: Omit<LeadJobDeps, 'db' | 'log'>;
    /** The file bucket (decision 0058); its jobs do nothing without one. */
    storage?: Storage;
    /** The orphan sweep only counts (STORAGE_SWEEP_DRY_RUN). */
    sweepDryRun?: boolean;
    /** The sign-in webhook (decision 0077); its job does nothing without it. */
    webhooks?: WebhookSettings | null;
    /** Chat host alerts (decision 0113); its job does nothing without them. */
    chatAlerts?: ChatSettings | null;
    /** Stripe, for referral credits it refused once (decision 0098); none without billing. */
    billing?: BillingProvider | null;
  },
): Jobs {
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
    // The contractor's own email (decision 0099): its own notice and its own
    // step, so one failing never stops the other.
    try {
      const n = await queueContractorCertificateEmails(
        db,
        options.publicUrl,
        DOCUMENT_REMINDER_DAYS,
        log,
      );
      if (n) {
        log.info({ contractorEmails: n }, 'queued contractor certificate emails');
        void sendEmail();
      }
    } catch (err) {
      log.error(
        { err, fn: 'app.contractor_certificates_due' },
        'queueing contractor certificate emails failed',
      );
    }
  };
  // Retention (decision 0021): records past each site's period, and sites whose
  // 30-day export window after cancelling has closed. Once a day is the
  // promise; both are idempotent, so a restart running them again is harmless.
  // Each step on its own: one failing never skips the other, and the error log
  // names the function that failed (decision 0021, addendum).
  const applyRetention = async () => {
    let visitsPurged: number | null = null;
    let sitesDeleted: number | null = null;
    try {
      const purged = await sql<{
        n: number;
      }>`SELECT app.purge_expired_records() AS n`.execute(db);
      visitsPurged = purged.rows[0]?.n ?? 0;
    } catch (err) {
      log.error(
        { err, fn: 'app.purge_expired_records' },
        'retention: app.purge_expired_records() failed',
      );
    }
    // Records from a site's previous system (decision 0060), on the same period.
    let previousRecordsPurged: number | null = null;
    try {
      const purged = await sql<{
        n: number;
      }>`SELECT app.purge_expired_previous_records() AS n`.execute(db);
      previousRecordsPurged = purged.rows[0]?.n ?? 0;
    } catch (err) {
      log.error(
        { err, fn: 'app.purge_expired_previous_records' },
        'retention: app.purge_expired_previous_records() failed',
      );
    }
    // Paper sheets (decision 0087), on the same period.
    let paperSheetsPurged: number | null = null;
    try {
      const purged = await sql<{
        n: number;
      }>`SELECT app.purge_expired_paper_sheets() AS n`.execute(db);
      paperSheetsPurged = purged.rows[0]?.n ?? 0;
    } catch (err) {
      log.error(
        { err, fn: 'app.purge_expired_paper_sheets' },
        'retention: app.purge_expired_paper_sheets() failed',
      );
    }
    try {
      const deleted = await sql<{
        n: number;
      }>`SELECT app.delete_ended_organizations(${options.billingEnabled}) AS n`.execute(db);
      sitesDeleted = deleted.rows[0]?.n ?? 0;
    } catch (err) {
      log.error(
        { err, fn: 'app.delete_ended_organizations' },
        'retention: app.delete_ended_organizations() failed',
      );
    }
    log.info(
      { visitsPurged, previousRecordsPurged, paperSheetsPurged, sitesDeleted },
      'retention applied',
    );
  };
  // The demo site's visits (decision 0049): hourly, deleting what was made
  // before the most recent 03:00 in Denver, so "erased every night" holds
  // through restarts. Nothing to do where there is no demo.
  const wipeDemo = async () => {
    try {
      const wiped = await sql<{ n: number }>`SELECT app.wipe_demo_data() AS n`.execute(db);
      const n = wiped.rows[0]?.n ?? 0;
      if (n) log.info({ visitsWiped: n }, 'demo wiped');
    } catch (err) {
      log.error({ err, fn: 'app.wipe_demo_data' }, 'demo: app.wipe_demo_data() failed');
    }
  };
  // Setup help (decision 0074): a helper past its 7 days leaves the team (the
  // session lookup already refuses it), and a form sent for setup help goes,
  // row and bucket object, 30 days after upload.
  const endSetupHelp = async () => {
    try {
      const r = await sql<{
        helpers_ended: number;
        forms_deleted: number;
      }>`SELECT * FROM app.end_setup_help()`.execute(db);
      const row = r.rows[0];
      if (row && (row.helpers_ended || row.forms_deleted))
        log.info(
          { helpersEnded: row.helpers_ended, formsDeleted: row.forms_deleted },
          'setup help ended',
        );
    } catch (err) {
      log.error({ err, fn: 'app.end_setup_help' }, 'setup help: app.end_setup_help() failed');
    }
  };
  // Staff emails (decision 0085): the weekly line, the daily log, and the
  // owners told of a host alert given up on. Hourly; each is queued once.
  const staffEmails = async () => {
    // The weekly email lists the week's seals: seal any day still due first.
    await sealRecords();
    try {
      const n = await queueStaffEmails(db, options.publicUrl, new Date(), log);
      if (n.weekly || n.daily || n.alertFailed) {
        log.info(n, 'staff emails queued');
        void sendEmail();
      }
    } catch (err) {
      log.error({ err, fn: 'app.staff_emails_due' }, 'staff emails: app.staff_emails_due() failed');
    }
  };
  // Draft a setup from the paper form (decision 0083): the backstop. A form is
  // deleted the moment its draft is made or fails; this clears one a restart
  // left held (15 minutes after sending), uploads never named, and every draft
  // 23 hours after sending. Runs whether or not the feature is on.
  // Certificate readings never tied to a document (decision 0109): the person
  // chose another file, or never finished. Gone after a day; hourly.
  const purgeUnlinkedReadings = async () => {
    try {
      const r = await sql<{
        n: number;
      }>`SELECT app.purge_unlinked_certificate_readings() AS n`.execute(db);
      const n = r.rows[0]?.n ?? 0;
      if (n) log.info({ certificateReadingsDeleted: n }, 'certificate readings deleted');
    } catch (err) {
      log.error(
        { err, fn: 'app.purge_unlinked_certificate_readings' },
        'certificate readings: app.purge_unlinked_certificate_readings() failed',
      );
    }
  };
  const deletePaperForms = async () => {
    try {
      const r = await sql<{
        forms_cleared: number;
        drafts_deleted: number;
      }>`SELECT * FROM app.delete_paper_form_drafts()`.execute(db);
      const row = r.rows[0];
      if (row && (row.forms_cleared || row.drafts_deleted))
        log.info(
          { paperFormsCleared: row.forms_cleared, paperDraftsDeleted: row.drafts_deleted },
          'paper forms deleted',
        );
    } catch (err) {
      log.error(
        { err, fn: 'app.delete_paper_form_drafts' },
        'paper forms: app.delete_paper_form_drafts() failed',
      );
    }
  };
  // The records seal (decision 0082): hourly, sealing each site's whole days
  // not yet sealed, so "nightly" holds through restarts. It sends no email:
  // the owners' weekly email carries the week's seals (sealsForWeek).
  const sealRecords = async () => {
    try {
      const r = await sql<{ n: number }>`SELECT app.seal_records() AS n`.execute(db);
      const n = r.rows[0]?.n ?? 0;
      if (n) log.info({ seals: n }, 'records sealed');
    } catch (err) {
      log.error({ err, fn: 'app.seal_records' }, 'seal: app.seal_records() failed');
    }
  };
  // The file bucket (decision 0058): confirm uploads a visit or booking waits
  // on, delete what the purge listed, and once a night remove objects nothing
  // refers to. Each one at a time per instance; several instances share the
  // work through leases.
  const storageJob = (name: string, run: () => Promise<unknown>) => {
    let running = false;
    return async () => {
      if (running || !options.storage || options.storage.mode !== 'direct') return;
      running = true;
      try {
        await run();
      } catch (err) {
        log.error({ err, job: name }, `storage: ${name} failed`);
      } finally {
        running = false;
      }
    };
  };
  const storage = options.storage;
  const verifyUploads = storageJob('verifier', () =>
    storage ? verifyPendingUploads(db, storage, log) : Promise.resolve(),
  );
  const deleteObjects = storageJob('deletions', () =>
    storage ? processDeletions(db, storage, log) : Promise.resolve(),
  );
  const sweep = storageJob('sweep', () =>
    storage
      ? nightlySweep(db, storage, log, { dryRun: options.sweepDryRun === true })
      : Promise.resolve(),
  );
  // The sign-in webhook (decision 0077): every 10 seconds, one run at a time
  // per instance; several instances share the work through row locks.
  let sendingWebhooks = false;
  const webhookSettings = options.webhooks;
  const sendWebhooks = async () => {
    if (sendingWebhooks || !webhookSettings) return;
    sendingWebhooks = true;
    try {
      await dispatchDueWebhooks(db, webhookSettings, log);
    } catch (err) {
      log.error({ err }, 'webhook dispatch failed');
    } finally {
      sendingWebhooks = false;
    }
  };
  // Chat host alerts (decision 0113): the same pace as the webhook, one run
  // at a time per instance. A kick that arrives mid-run is remembered.
  const chat = { sending: false, again: false };
  const chatSettings = options.chatAlerts;
  const sendChat = async () => {
    if (!chatSettings) return;
    if (chat.sending) {
      chat.again = true;
      return;
    }
    chat.sending = true;
    try {
      do {
        chat.again = false;
        await dispatchDueChat(db, chatSettings, log);
      } while (chat.again as boolean);
    } catch (err) {
      log.error({ err }, 'chat dispatch failed');
    } finally {
      chat.sending = false;
    }
  };
  // Referral credits (decision 0098): a paid invoice whose handling did not
  // finish, and a credit or reversal Stripe refused, tried again with backoff
  // (5 minutes, doubling, at most a day apart; 12 tries). One run at a time.
  let retryingReferrals = false;
  const billingProvider = options.billing ?? null;
  const referralRetries = async () => {
    if (retryingReferrals || !billingProvider) return;
    retryingReferrals = true;
    try {
      await retryReferrals(db, {
        provider: billingProvider,
        publicUrl: options.publicUrl,
        emailQueued: () => void sendEmail(),
        log,
      });
    } catch (err) {
      log.error({ err, fn: 'app.claim_referral_retries' }, 'referral retries failed');
    } finally {
      retryingReferrals = false;
    }
  };
  const timers = [
    setInterval(() => void referralRetries(), 5 * 60_000),
    setInterval(() => void sendWebhooks(), 10_000),
    setInterval(() => void sendChat(), 10_000),
    setInterval(() => void verifyUploads(), 60_000),
    setInterval(() => void deleteObjects(), 5 * 60_000),
    setInterval(() => void sweep(), 10 * 60_000),
    setInterval(() => void sendEmail(), 15_000),
    setInterval(() => void closeStale(), 5 * 60_000),
    setInterval(() => void remindDocuments(), 60 * 60_000),
    setInterval(() => void applyRetention(), 24 * 60 * 60_000),
    setInterval(() => void wipeDemo(), 60 * 60_000),
    setInterval(() => void endSetupHelp(), 60 * 60_000),
    setInterval(() => void staffEmails(), 60 * 60_000),
    setInterval(() => void deletePaperForms(), 10 * 60_000),
    setInterval(() => void purgeUnlinkedReadings(), 60 * 60_000),
    setInterval(() => void sealRecords(), 60 * 60_000),
  ];
  void closeStale();
  void remindDocuments();
  void applyRetention();
  void wipeDemo();
  void endSetupHelp();
  void staffEmails();
  void deletePaperForms();
  void purgeUnlinkedReadings();
  void sealRecords();
  // Lead follow-up (decision 0023): its own timers, off unless LEADS_ENABLED.
  const leads = options.leads
    ? startLeadJobs({ ...options.leads, db, log })
    : { kick: () => undefined, stop: () => undefined };
  return {
    kickEmail: () => void sendEmail(),
    kickLeads: leads.kick,
    kickChat: () => void sendChat(),
    stop: () => {
      timers.forEach(clearInterval);
      leads.stop();
    },
  };
}
