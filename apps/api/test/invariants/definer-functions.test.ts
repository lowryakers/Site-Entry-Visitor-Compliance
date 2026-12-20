// INVARIANT: the only code that can see across tenants is a short, reviewed list
// of SECURITY DEFINER functions, each owned by app_resolver (which cannot log
// in), each with a fixed search_path, none callable by PUBLIC.
import { randomBytes, createHash } from 'node:crypto';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createOrg, ownerClient, runtimeDatabase } from '../support/db.ts';

// Adding a function here lets it read across customers. It changes in review, on purpose.
const REVIEWED = [
  'app.claim_outbound_emails(p_limit integer)',
  // The file bucket (decision 0058): the verifier's lease, the monitor's two
  // counts, the backfill's page of ids and sizes, and its one permitted move.
  'app.claim_pending_uploads(p_limit integer)',
  // The sign-in webhook's sender (decision 0077): ids of due deliveries, at every site.
  'app.claim_webhook_deliveries(p_limit integer, p_max_attempts integer)',
  // Chat host alerts' sender (decision 0113): ids of due deliveries, at every
  // site but the demo; also clears a sent email's data once no chat delivery
  // waits for it.
  'app.claim_chat_deliveries(p_limit integer, p_max_attempts integer)',
  'app.move_to_storage(p_table text, p_id uuid, p_key text, p_sha256 text)',
  'app.storage_backfill_candidates(p_table text, p_after_at timestamp with time zone, p_after_id uuid, p_limit integer)',
  'app.storage_upload_counts()',
  // Our own check-in record (decision 0075): sums across every site but the
  // demo for 30 days, and how many sites are behind them. No row, no site.
  'app.check_in_record(p_through date)',
  'app.close_stale_visits()',
  // Contractor certificate emails (decision 0099): which certificates are due
  // a contractor email, at every site but the demo. Ids only, never a name or
  // an address; the email is written in the site's own transaction.
  'app.contractor_certificates_due(p_days integer)',
  'app.delete_ended_organizations(p_billing_enabled boolean)',
  'app.delete_organization(p_org uuid)',
  // The live demo (decision 0049): its one site, its daily count, its marking, its wipe.
  'app.demo_organization()',
  'app.demo_visits_today()',
  // Setup help (decision 0074): ends helpers past their 7 days, deletes forms
  // 30 days old (listing their bucket objects), and the helper's audit entries
  // past the site's period. Returns two counts, never a row.
  'app.end_setup_help()',
  // Draft a setup from the paper form (decision 0083): deletes every form sent,
  // and its draft, 23 hours after sending (listing bucket objects). Returns a count.
  'app.delete_paper_form_drafts()',
  'app.find_login_accounts(p_email text)',
  'app.finish_outbound_email(p_id uuid, p_error text)',
  // Lead follow-up (decision 0023): per site, only getting-started milestones.
  'app.growth_lead_signals(p_orgs uuid[])',
  'app.is_demo_organization(p_org uuid)',
  'app.mark_demo_organization(p_org uuid)',
  'app.purge_expired_records()',
  // Records from a site's previous system past its period (decision 0060).
  'app.purge_expired_previous_records()',
  // Paper sheets past their site's period, with their bucket objects (decision 0087).
  'app.purge_expired_paper_sheets()',
  // Certificate readings never tied to a document, a day old (decision 0109). A count.
  'app.purge_unlinked_certificate_readings()',
  'app.queue_document_reminders(p_days integer)',
  // Give a month, get a month (decision 0098): sign-up's lookup of a code
  // (the referrer's organization id, nothing else), and the jobs loop's ids of
  // referrals with work due again.
  'app.referrer_for_code(p_code text)',
  'app.claim_referral_retries(p_limit integer)',
  // A booking page and a booking link, opened before the org is known (decision 0047).
  // An auditor's link (decision 0082), opened before the org is known; and
  // the nightly seal of each site's evidence, which emails its owners.
  'app.resolve_auditor_link(p_token_hash text)',
  'app.seal_records()',
  'app.resolve_booking_page(p_token_hash text)',
  'app.resolve_booking_token(p_token_hash text)',
  // A contractor's certificate link or its opt-out, opened before the org is
  // known (decision 0099): which link, and which of its two tokens.
  'app.resolve_certificate_link(p_token_hash text)',
  'app.resolve_entry_point(p_token_hash text)',
  // An invite link, opened before the org is known (decision 0088).
  'app.resolve_invite_token(p_token_hash text)',
  'app.resolve_login_token(p_token_hash text)',
  'app.resolve_session(p_token_hash text)',
  // A safety video watch ticket's link, opened on the visitor's own phone
  // before the org is known (decision 0089).
  'app.resolve_video_ticket(p_token_hash text)',
  // Staff emails (decision 0085): which site has a weekly line, a daily log or
  // a given-up host alert due. Returns ids, a kind, a key and a time zone, never
  // a name or an address; also drops its own bookkeeping after 90 days.
  'app.staff_emails_due(p_now timestamp with time zone)',
  'app.wipe_demo_data()',
];

let db: Database;
let owner: pg.Client;

beforeAll(async () => {
  db = runtimeDatabase();
  owner = await ownerClient();
});
afterAll(async () => {
  await db.destroy();
  await owner.end();
});

describe('catalog', () => {
  it('has exactly the reviewed definer functions, each locked down', async () => {
    const { rows } = await owner.query<{
      signature: string;
      owner: string;
      config: string[] | null;
      public_can_execute: boolean;
    }>(`
      SELECT n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')' AS signature,
             pg_get_userbyid(p.proowner) AS owner,
             p.proconfig::text[] AS config,
             has_function_privilege('public', p.oid, 'EXECUTE') AS public_can_execute
      FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
      WHERE p.prosecdef AND n.nspname NOT IN ('pg_catalog', 'information_schema')
      ORDER BY 1`);
    expect(rows.map((r) => r.signature)).toEqual([...REVIEWED].sort());
    for (const r of rows) {
      expect(r.owner, r.signature).toBe('app_resolver');
      expect(r.config ?? [], r.signature).toContain('search_path=pg_catalog, pg_temp');
      expect(r.public_can_execute, r.signature).toBe(false);
    }
  });

  it('app_resolver cannot log in', async () => {
    const { rows } = await owner.query(
      `SELECT rolcanlogin FROM pg_roles WHERE rolname = 'app_resolver'`,
    );
    expect(rows).toEqual([{ rolcanlogin: false }]);
  });
});

describe('resolve_entry_point', () => {
  const token = () => randomBytes(24).toString('base64url');
  const hash = (t: string) => createHash('sha256').update(t).digest('hex');
  const resolve = async (t: string) =>
    (await sql<{ org_id: string }>`SELECT * FROM app.resolve_entry_point(${hash(t)})`.execute(db))
      .rows;

  let orgId: string;
  let live: string;
  let revoked: string;

  beforeAll(async () => {
    orgId = await createOrg(db);
    live = token();
    revoked = token();
    await withTenant(db, orgId, async (tx) => {
      const loc = await tx
        .insertInto('locations')
        .values({ org_id: orgId, name: 'Plant', timezone: 'America/Denver' })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('entry_points')
        .values([
          { org_id: orgId, location_id: loc.id, kind: 'qr', label: 'Gate', token_hash: hash(live) },
          {
            org_id: orgId,
            location_id: loc.id,
            kind: 'qr',
            label: 'Old poster',
            token_hash: hash(revoked),
            revoked_at: new Date(),
          },
        ])
        .execute();
    });
  });

  it('finds the org of a live token with no org set', async () => {
    expect((await resolve(live)).map((r) => r.org_id)).toEqual([orgId]);
  });

  it('finds nothing for a revoked or unknown token', async () => {
    expect(await resolve(revoked)).toEqual([]);
    expect(await resolve(token())).toEqual([]);
  });
});
