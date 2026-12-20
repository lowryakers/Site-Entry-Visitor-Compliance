// One factory per tenant table, used by the tenant-isolation suite.
//
// The record type is keyed by every table in the generated schema, so adding a
// table without adding its factory here is a type error, and the isolation
// suite then proves the new table cannot leak between customers. Nobody has to
// remember to write that test.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type { TenantTx } from '../../src/db/tenant.ts';
import type { DB } from '../../src/db/schema.gen.ts';

// Every table in `public`. Lead data in `growth` is Clinker's own, not a
// tenant's (decision 0023), and has its own checks (test/support/growth.ts).
// The `storage` schema is the bucket's bookkeeping, nobody's data (decision
// 0058), checked in test/support/storage-tables.ts.
export type TenantTable = Exclude<keyof DB, `growth.${string}` | `storage.${string}`>;

/**
 * Inserts one row belonging to `orgId` using `tx`, creating whatever it depends
 * on. The rows' tenant key is always `orgId`, even when `tx` is scoped to
 * another organization: that is how the suite checks that the database refuses
 * a cross-tenant write.
 */
export type Factory = (tx: TenantTx, orgId: string) => Promise<unknown>;

/** The column each table's policy filters on. */
export const TENANT_KEY: Record<TenantTable, string> = {
  organizations: 'id',
  locations: 'org_id',
  audit_log: 'org_id',
  entry_points: 'org_id',
  visitor_types: 'org_id',
  agreements: 'org_id',
  agreement_revisions: 'org_id',
  visitor_type_agreements: 'org_id',
  people: 'org_id',
  visits: 'org_id',
  signatures: 'org_id',
  users: 'org_id',
  login_tokens: 'org_id',
  sessions: 'org_id',
  outbound_emails: 'org_id',
  org_logos: 'org_id',
  org_branding: 'org_id',
  subscriptions: 'org_id',
  billing_events: 'org_id',
  guarantee_refund_events: 'org_id',
  documents: 'org_id',
  pending_uploads: 'org_id',
  visit_documents: 'org_id',
  document_notices: 'org_id',
  hosts: 'org_id',
  roll_calls: 'org_id',
  roll_call_people: 'org_id',
  legal_acceptances: 'org_id',
  returning_tokens: 'org_id',
  signature_reuses: 'org_id',
  retention_events: 'org_id',
  booking_settings: 'org_id',
  bookings: 'org_id',
  booking_files: 'org_id',
  previous_records: 'org_id',
  setup_forms: 'org_id',
  paper_form_drafts: 'org_id',
  paper_sheets: 'org_id',
  paper_sheet_readings: 'org_id',
  paper_sheet_confirmations: 'org_id',
  paper_sheet_rows: 'org_id',
  review_asks: 'org_id',
  staff_email_settings: 'org_id',
  staff_email_runs: 'org_id',
  auditor_links: 'org_id',
  record_seals: 'org_id',
  pack_baselines: 'org_id',
  webhook_endpoints: 'org_id',
  webhook_deliveries: 'org_id',
  chat_connections: 'org_id',
  chat_oauth_states: 'org_id',
  chat_deliveries: 'org_id',
  check_in_counts: 'org_id',
  invites: 'org_id',
  invite_signatures: 'org_id',
  safety_videos: 'org_id',
  invite_video_watches: 'org_id',
  visit_video_watches: 'org_id',
  video_watch_tickets: 'org_id',
  user_locations: 'org_id',
  certificate_links: 'org_id',
  certificate_email_opt_outs: 'org_id',
  referral_codes: 'org_id',
  referrals: 'org_id',
  referred_sites: 'org_id',
  referral_credits: 'org_id',
  ai_usage: 'org_id',
  certificate_readings: 'org_id',
  certificate_details: 'org_id',
};

/** A referral code: 8 characters from the alphabet without look-alikes (decision 0098). */
export const referralCodeFor = () =>
  Array.from(randomBytes(8), (b) => '23456789ABCDEFGHJKMNPQRSTUVWXYZ'[b % 31]).join('');

const hex64 = () => randomBytes(32).toString('hex');
const slug = (prefix: string) => `${prefix}_${randomUUID().slice(0, 8)}`;

async function makeLocation(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('locations')
    .values({ org_id: orgId, name: 'Main plant', timezone: 'America/Denver' })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makePaperSheet(tx: TenantTx, orgId: string) {
  const data = Buffer.from('%PDF-1.4 a paper sign-in sheet');
  return tx
    .insertInto('paper_sheets')
    .values({
      org_id: orgId,
      location_id: await makeLocation(tx, orgId),
      original_filename: 'sheet.pdf',
      content_type: 'application/pdf',
      size_bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
      data,
      covered_from: '2026-12-01',
      covered_to: '2026-12-01',
      names: ['Ana Ruiz'],
      uploaded_by: await makeUser(tx, orgId),
    })
    .returning(['id', 'location_id', 'uploaded_by'])
    .executeTakeFirstOrThrow();
}

async function makeSheetReading(tx: TenantTx, orgId: string) {
  const sheet = await makePaperSheet(tx, orgId);
  const clear = (value: string) => ({ value, state: 'clear' });
  const blank = { value: null, state: 'blank' };
  return tx
    .insertInto('paper_sheet_readings')
    .values({
      org_id: orgId,
      location_id: sheet.location_id,
      paper_sheet_id: sheet.id,
      rows: JSON.stringify([
        {
          date: clear('2026-12-01'),
          visitorName: clear('Ana Ruiz'),
          company: blank,
          host: { value: null, state: 'unclear' },
          timeIn: clear('8:15'),
          timeOut: blank,
        },
      ]),
      read_by: sheet.uploaded_by,
    })
    .returning(['id', 'location_id', 'paper_sheet_id', 'read_by'])
    .executeTakeFirstOrThrow();
}

async function makeSheetConfirmation(tx: TenantTx, orgId: string) {
  const reading = await makeSheetReading(tx, orgId);
  return tx
    .insertInto('paper_sheet_confirmations')
    .values({
      org_id: orgId,
      location_id: reading.location_id,
      paper_sheet_id: reading.paper_sheet_id,
      reading_id: reading.id,
      row_count: 1,
      confirmed_by: reading.read_by,
    })
    .returning(['id', 'location_id', 'paper_sheet_id'])
    .executeTakeFirstOrThrow();
}

async function makeEntryPoint(tx: TenantTx, orgId: string) {
  const location_id = await makeLocation(tx, orgId);
  const row = await tx
    .insertInto('entry_points')
    .values({ org_id: orgId, location_id, kind: 'qr', label: 'Front gate', token_hash: hex64() })
    .returning(['id', 'location_id'])
    .executeTakeFirstOrThrow();
  return row;
}

async function makeVisitorType(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('visitor_types')
    .values({ org_id: orgId, key: slug('guest'), name: JSON.stringify({ en: 'Guest' }) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeAgreement(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('agreements')
    .values({ org_id: orgId, key: slug('rules') })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function makeRevision(tx: TenantTx, orgId: string): Promise<string> {
  const agreement_id = await makeAgreement(tx, orgId);
  const row = await tx
    .insertInto('agreement_revisions')
    .values({
      org_id: orgId,
      agreement_id,
      revision: 1,
      title: JSON.stringify({ en: 'Site rules' }),
      body: JSON.stringify({ en: 'Wear a hairnet.' }),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makePerson(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('people')
    .values({ org_id: orgId, first_name: 'Ana', last_name: 'Ruiz' })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function makeVisit(tx: TenantTx, orgId: string): Promise<string> {
  const entry = await makeEntryPoint(tx, orgId);
  const row = await tx
    .insertInto('visits')
    .values({
      org_id: orgId,
      location_id: entry.location_id,
      entry_point_id: entry.id,
      person_id: await makePerson(tx, orgId),
      visitor_type_id: await makeVisitorType(tx, orgId),
      language: 'en',
      pass_token_hash: hex64(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeBooking(tx: TenantTx, orgId: string): Promise<string> {
  const starts = new Date(Date.now() + 86_400_000);
  const row = await tx
    .insertInto('bookings')
    .values({
      org_id: orgId,
      location_id: await makeLocation(tx, orgId),
      kind: 'delivery',
      starts_at: starts,
      ends_at: new Date(starts.getTime() + 3_600_000),
      status: 'booked',
      booker_name: 'Sam Lee',
      booker_company: 'Acme Freight',
      booker_email: 'sam@example.com',
      language: 'en',
      confirmation_code: 'K7M2QX',
      manage_token_hash: hex64(),
      details_token_hash: hex64(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

const MADE_UP_READ = {
  insured: { value: 'Made-up Mechanical LLC', legibility: 'clear' },
  insurer: { value: 'Made-up Mutual', legibility: 'clear' },
  coverages: [
    {
      type: { value: 'General liability', legibility: 'clear' },
      policyNumber: { value: 'GL-000-TEST', legibility: 'clear' },
      effectiveOn: { value: '2026-01-01', legibility: 'clear' },
      expiresOn: { value: '2027-01-01', legibility: 'unclear' },
    },
  ],
};

/** A certificate reading tied to a made-up document (decision 0109). */
async function makeCertificateReading(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('certificate_readings')
    .values({
      org_id: orgId,
      document_id: await makeDocument(tx, orgId),
      sha256: hex64(),
      read: JSON.stringify(MADE_UP_READ),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

export async function makeDocument(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('documents')
    .values({
      org_id: orgId,
      person_id: await makePerson(tx, orgId),
      kind: 'insurance',
      expires_on: '2030-01-01',
      content_type: 'application/pdf',
      data: Buffer.from('%PDF-1.4'),
      sha256: hex64(),
      token_hash: hex64(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeUser(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('users')
    .values({
      org_id: orgId,
      email: `${randomUUID().slice(0, 8)}@example.com`,
      name: 'Sam Lee',
      role: 'admin',
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

// Made already switched off, so a site can have any number (only one may be on).
async function makeInvite(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('invites')
    .values({
      org_id: orgId,
      location_id: await makeLocation(tx, orgId),
      visitor_type_id: await makeVisitorType(tx, orgId),
      first_name: 'Ana',
      last_name: 'Ruiz',
      email: 'ana@example.com',
      visit_on: '2030-01-01',
      language: 'en',
      token_hash: hex64(),
      invited_by: await makeUser(tx, orgId),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeSafetyVideo(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('safety_videos')
    .values({
      org_id: orgId,
      location_id: await makeLocation(tx, orgId),
      version: 1,
      content_type: 'video/mp4',
      size_bytes: 4,
      sha256: hex64(),
      data: Buffer.from('test'),
      uploaded_by: await makeUser(tx, orgId),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeChatConnection(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('chat_connections')
    .values({
      id: randomUUID(),
      org_id: orgId,
      service: 'google_chat',
      url_ciphertext: 'v1.aXY.dGFn.c2VhbGVk',
      url_host: 'chat.googleapis.com',
      created_by: await makeUser(tx, orgId),
      disabled_at: new Date(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeWebhookEndpoint(tx: TenantTx, orgId: string): Promise<string> {
  const row = await tx
    .insertInto('webhook_endpoints')
    .values({
      id: randomUUID(),
      org_id: orgId,
      url: 'https://hooks.example.com/entrisa',
      secret_ciphertext: 'v1.aXY.dGFn.c2VhbGVk',
      created_by: await makeUser(tx, orgId),
      disabled_at: new Date(),
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

async function makeRollCall(tx: TenantTx, orgId: string): Promise<string> {
  const user = await makeUser(tx, orgId);
  const row = await tx
    .insertInto('roll_calls')
    // Finished, so a test can make as many as it needs (only one may be open).
    // Both times from the database's clock, as the app does.
    .values({
      org_id: orgId,
      started_by: user,
      finished_by: user,
      started_at: sql`now()`,
      finished_at: sql`now()`,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  return row.id;
}

const inAnHour = () => new Date(Date.now() + 3_600_000);

export const FACTORIES: Record<TenantTable, Factory> = {
  // A person given one location (decision 0106).
  user_locations: async (tx, orgId) =>
    tx
      .insertInto('user_locations')
      .values({
        org_id: orgId,
        user_id: await makeUser(tx, orgId),
        location_id: await makeLocation(tx, orgId),
      })
      .execute(),
  // Give a month, get a month (decision 0098). The other customer in a
  // referral is a stranger's id here: its rows carry no key to it.
  referral_codes: (tx, orgId) =>
    tx.insertInto('referral_codes').values({ org_id: orgId, code: referralCodeFor() }).execute(),
  referrals: (tx, orgId) =>
    tx
      .insertInto('referrals')
      .values({ org_id: orgId, referrer_org_id: randomUUID(), code: referralCodeFor() })
      .execute(),
  referred_sites: (tx, orgId) =>
    tx.insertInto('referred_sites').values({ org_id: orgId, referral_id: randomUUID() }).execute(),
  referral_credits: (tx, orgId) =>
    tx
      .insertInto('referral_credits')
      .values({
        org_id: orgId,
        referral_id: randomUUID(),
        side: 'referred',
        kind: 'credited',
        amount_cents: 4_900,
        currency: 'usd',
        stripe_customer_id: 'cus_factory',
        stripe_balance_transaction_id: `cbtxn_${randomUUID().replaceAll('-', '')}`,
      })
      .execute(),
  auditor_links: async (tx, orgId) =>
    tx
      .insertInto('auditor_links')
      .values({
        org_id: orgId,
        token_hash: createHash('sha256').update(randomBytes(24)).digest('hex'),
        from_date: '2026-01-01',
        to_date: '2026-01-31',
        expires_at: sql<Date>`now() + interval '7 days'`,
        created_by: await makeUser(tx, orgId),
      })
      .execute(),
  // A first seal (no previous) on a far-off random day: a site has one seal a day.
  record_seals: (tx, orgId) =>
    tx
      .insertInto('record_seals')
      .values({
        org_id: orgId,
        day: sql<string>`date '2000-01-01' + floor(random() * 3000000)::int`,
        timezone: 'UTC',
        evidence_rows: 0,
        digest: 'a'.repeat(64),
        hash: 'b'.repeat(64),
      })
      .execute(),
  webhook_endpoints: makeWebhookEndpoint,
  chat_connections: makeChatConnection,
  chat_oauth_states: async (tx, orgId) =>
    tx
      .insertInto('chat_oauth_states')
      .values({
        org_id: orgId,
        user_id: await makeUser(tx, orgId),
        state_hash: hex64(),
        expires_at: inAnHour(),
      })
      .execute(),
  chat_deliveries: async (tx, orgId) => {
    const email = await tx
      .insertInto('outbound_emails')
      .values({
        org_id: orgId,
        to_address: 'host@example.com',
        template: 'visitor_arrived',
        language: 'en',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return tx
      .insertInto('chat_deliveries')
      .values({
        org_id: orgId,
        connection_id: await makeChatConnection(tx, orgId),
        kind: 'alert',
        email_id: email.id,
      })
      .execute();
  },
  webhook_deliveries: async (tx, orgId) =>
    tx
      .insertInto('webhook_deliveries')
      .values({
        org_id: orgId,
        endpoint_id: await makeWebhookEndpoint(tx, orgId),
        visit_id: await makeVisit(tx, orgId),
        event: 'visit.signed_in',
      })
      .execute(),
  booking_settings: async (tx, orgId) => {
    const token = randomBytes(24).toString('base64url');
    return tx
      .insertInto('booking_settings')
      .values({
        org_id: orgId,
        location_id: await makeLocation(tx, orgId),
        page_token: token,
        page_token_hash: createHash('sha256').update(token).digest('hex'),
      })
      .execute();
  },
  bookings: makeBooking,
  invites: makeInvite,
  safety_videos: makeSafetyVideo,
  invite_video_watches: async (tx, orgId) =>
    tx
      .insertInto('invite_video_watches')
      .values({
        org_id: orgId,
        invite_id: await makeInvite(tx, orgId),
        video_id: await makeSafetyVideo(tx, orgId),
        video_version: 1,
      })
      .execute(),
  video_watch_tickets: async (tx, orgId) => {
    const entry = await makeEntryPoint(tx, orgId);
    return tx
      .insertInto('video_watch_tickets')
      .values({
        org_id: orgId,
        location_id: entry.location_id,
        entry_point_id: entry.id,
        video_id: await makeSafetyVideo(tx, orgId),
        token_hash: hex64(),
      })
      .execute();
  },
  visit_video_watches: async (tx, orgId) =>
    tx
      .insertInto('visit_video_watches')
      .values({
        org_id: orgId,
        visit_id: await makeVisit(tx, orgId),
        video_id: await makeSafetyVideo(tx, orgId),
        video_version: 1,
        watched_at: sql<Date>`now()`,
        place: 'gate',
      })
      .execute(),
  invite_signatures: async (tx, orgId) =>
    tx
      .insertInto('invite_signatures')
      .values({
        org_id: orgId,
        invite_id: await makeInvite(tx, orgId),
        agreement_revision_id: await makeRevision(tx, orgId),
        language: 'en',
        signed_name: 'Ana Ruiz',
        method: 'typed',
      })
      .execute(),
  pending_uploads: async (tx, orgId) =>
    tx
      .insertInto('pending_uploads')
      .values({
        org_id: orgId,
        location_id: await makeLocation(tx, orgId),
        scope: 'entry',
        kind: 'insurance',
        storage_key: `${orgId}/${randomUUID()}`,
        content_type: 'application/pdf',
        size_bytes: 8,
        sha256: hex64(),
        expires_on: '2030-01-01',
      })
      .execute(),
  booking_files: async (tx, orgId) =>
    tx
      .insertInto('booking_files')
      .values({
        org_id: orgId,
        booking_id: await makeBooking(tx, orgId),
        content_type: 'application/pdf',
        data: Buffer.from('%PDF-1.4'),
        sha256: hex64(),
      })
      .execute(),
  previous_records: async (tx, orgId) => {
    const data = Buffer.from('name,signed in\nAna Ruiz,2026-01-05\n');
    return tx
      .insertInto('previous_records')
      .values({
        org_id: orgId,
        location_id: await makeLocation(tx, orgId),
        original_filename: 'old-log.csv',
        content_type: 'text/csv',
        size_bytes: data.length,
        sha256: createHash('sha256').update(data).digest('hex'),
        data,
        uploaded_by: await makeUser(tx, orgId),
      })
      .execute();
  },
  staff_email_settings: (tx, orgId) =>
    tx
      .insertInto('staff_email_settings')
      .values({ org_id: orgId, weekly_summary: false, daily_log_to: 'gate@example.com' })
      .execute(),
  staff_email_runs: (tx, orgId) =>
    tx
      .insertInto('staff_email_runs')
      .values({ org_id: orgId, kind: 'weekly', key: '2026-12-07' })
      .execute(),
  setup_forms: async (tx, orgId) => {
    const data = Buffer.from('%PDF-1.4 sign-in form');
    return tx
      .insertInto('setup_forms')
      .values({
        org_id: orgId,
        original_filename: 'our-form.pdf',
        content_type: 'application/pdf',
        size_bytes: data.length,
        sha256: createHash('sha256').update(data).digest('hex'),
        data,
        uploaded_by: await makeUser(tx, orgId),
      })
      .execute();
  },
  paper_form_drafts: async (tx, orgId) => {
    const text = 'Visitor sign-in. Wear safety glasses.';
    return tx
      .insertInto('paper_form_drafts')
      .values({
        org_id: orgId,
        created_by: await makeUser(tx, orgId),
        content_type: 'text/plain',
        size_bytes: Buffer.byteLength(text),
        sha256: createHash('sha256').update(text).digest('hex'),
        source_text: text,
      })
      .execute();
  },
  paper_sheets: makePaperSheet,
  // Reading a sheet's names (decision 0110): a reading, a confirmation and its rows.
  paper_sheet_readings: makeSheetReading,
  paper_sheet_confirmations: makeSheetConfirmation,
  paper_sheet_rows: async (tx, orgId) => {
    const c = await makeSheetConfirmation(tx, orgId);
    return tx
      .insertInto('paper_sheet_rows')
      .values({
        org_id: orgId,
        location_id: c.location_id,
        paper_sheet_id: c.paper_sheet_id,
        confirmation_id: c.id,
        position: 1,
        visit_date: '2026-12-01',
        visitor_name: 'Ana Ruiz',
        company: 'Ruiz Hauling',
        host: null,
        time_in: '8:15',
        time_out: null,
      })
      .execute();
  },
  // The org row already exists for the scoped org; a second one is inserted only
  // in the cross-tenant case, where it must be refused.
  organizations: (tx, orgId) =>
    tx
      .insertInto('organizations')
      .values({ id: orgId, name: `Org ${randomUUID().slice(0, 8)}` })
      .execute(),
  locations: makeLocation,
  audit_log: (tx, orgId) =>
    tx
      .insertInto('audit_log')
      .values({ org_id: orgId, actor_type: 'system', action: 'test.event' })
      .execute(),
  entry_points: makeEntryPoint,
  visitor_types: makeVisitorType,
  agreements: makeAgreement,
  agreement_revisions: makeRevision,
  visitor_type_agreements: async (tx, orgId) =>
    tx
      .insertInto('visitor_type_agreements')
      .values({
        org_id: orgId,
        visitor_type_id: await makeVisitorType(tx, orgId),
        agreement_id: await makeAgreement(tx, orgId),
        position: 0,
      })
      .execute(),
  people: makePerson,
  users: makeUser,
  login_tokens: async (tx, orgId) =>
    tx
      .insertInto('login_tokens')
      .values({
        org_id: orgId,
        user_id: await makeUser(tx, orgId),
        token_hash: hex64(),
        expires_at: inAnHour(),
      })
      .execute(),
  sessions: async (tx, orgId) =>
    tx
      .insertInto('sessions')
      .values({
        org_id: orgId,
        user_id: await makeUser(tx, orgId),
        token_hash: hex64(),
        expires_at: inAnHour(),
      })
      .execute(),
  outbound_emails: (tx, orgId) =>
    tx
      .insertInto('outbound_emails')
      .values({
        org_id: orgId,
        to_address: 'sam@example.com',
        template: 'login_link',
        language: 'en',
      })
      .execute(),
  visits: makeVisit,
  documents: makeDocument,
  roll_calls: makeRollCall,
  legal_acceptances: async (tx, orgId) =>
    tx
      .insertInto('legal_acceptances')
      .values({
        org_id: orgId,
        user_id: await makeUser(tx, orgId),
        document: 'terms',
        version: '2026-12',
      })
      .execute(),
  roll_call_people: async (tx, orgId) =>
    tx
      .insertInto('roll_call_people')
      .values({
        org_id: orgId,
        roll_call_id: await makeRollCall(tx, orgId),
        visit_id: await makeVisit(tx, orgId),
      })
      .execute(),
  hosts: (tx, orgId) =>
    tx
      .insertInto('hosts')
      .values({
        org_id: orgId,
        name: 'Sam Lee',
        email: `sam-${randomUUID().slice(0, 8)}@example.com`,
      })
      .execute(),
  visit_documents: async (tx, orgId) =>
    tx
      .insertInto('visit_documents')
      .values({
        org_id: orgId,
        visit_id: await makeVisit(tx, orgId),
        document_id: await makeDocument(tx, orgId),
        current: true,
      })
      .execute(),
  // Contractor certificate emails (decision 0099).
  certificate_links: async (tx, orgId) => {
    const document = await tx
      .selectFrom('documents')
      .select(['id', 'person_id'])
      .where('id', '=', await makeDocument(tx, orgId))
      .executeTakeFirstOrThrow();
    return tx
      .insertInto('certificate_links')
      .values({
        org_id: orgId,
        person_id: document.person_id,
        document_id: document.id,
        location_id: await makeLocation(tx, orgId),
        language: 'en',
        token_hash: hex64(),
        stop_token_hash: hex64(),
        expires_at: inAnHour(),
      })
      .execute();
  },
  certificate_email_opt_outs: async (tx, orgId) =>
    tx
      .insertInto('certificate_email_opt_outs')
      .values({
        org_id: orgId,
        person_id: await makePerson(tx, orgId),
        location_id: await makeLocation(tx, orgId),
      })
      .execute(),
  document_notices: async (tx, orgId) =>
    tx
      .insertInto('document_notices')
      .values({ org_id: orgId, document_id: await makeDocument(tx, orgId), notice: 'expiring' })
      .execute(),
  signatures: async (tx, orgId) =>
    tx
      .insertInto('signatures')
      .values({
        org_id: orgId,
        visit_id: await makeVisit(tx, orgId),
        agreement_revision_id: await makeRevision(tx, orgId),
        language: 'en',
        signed_name: 'Ana Ruiz',
        method: 'typed',
      })
      .execute(),
  returning_tokens: async (tx, orgId) =>
    tx
      .insertInto('returning_tokens')
      .values({ org_id: orgId, person_id: await makePerson(tx, orgId), token_hash: hex64() })
      .execute(),
  signature_reuses: async (tx, orgId) => {
    // A visit covered by an earlier signature of the same revision.
    const revision = await makeRevision(tx, orgId);
    const signature = await tx
      .insertInto('signatures')
      .values({
        org_id: orgId,
        visit_id: await makeVisit(tx, orgId),
        agreement_revision_id: revision,
        language: 'en',
        signed_name: 'Ana Ruiz',
        method: 'typed',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return tx
      .insertInto('signature_reuses')
      .values({
        org_id: orgId,
        visit_id: await makeVisit(tx, orgId),
        signature_id: signature.id,
        agreement_revision_id: revision,
        reuse_rule: 'months',
        reuse_months: 12,
      })
      .execute();
  },
  org_logos: (tx, orgId) =>
    tx
      .insertInto('org_logos')
      .values({
        org_id: orgId,
        content_type: 'image/png',
        data: Buffer.from([0x89, 0x50, 0x4e, 0x47]),
        sha256: hex64(),
      })
      .execute(),
  org_branding: (tx, orgId) =>
    tx
      .insertInto('org_branding')
      .values({
        org_id: orgId,
        brand_color: '#1A73E8',
        welcome: JSON.stringify({ en: 'Welcome', es: 'Bienvenido' }),
      })
      .execute(),
  subscriptions: (tx, orgId) =>
    tx
      .insertInto('subscriptions')
      .values({
        org_id: orgId,
        stripe_customer_id: `cus_${randomUUID().slice(0, 8)}`,
        stripe_subscription_id: `sub_${randomUUID().slice(0, 8)}`,
        status: 'trialing',
        last_event_at: new Date(),
      })
      .execute(),
  retention_events: (tx, orgId) =>
    tx
      .insertInto('retention_events')
      .values({ org_id: orgId, reason: 'too_expensive', plan: 'monthly', trialing: false })
      .execute(),
  billing_events: (tx, orgId) =>
    tx
      .insertInto('billing_events')
      .values({
        org_id: orgId,
        stripe_event_id: `evt_${randomUUID()}`,
        type: 'customer.subscription.created',
      })
      .execute(),
  guarantee_refund_events: (tx, orgId) =>
    tx
      .insertInto('guarantee_refund_events')
      // 'failed' may repeat; 'requested' and 'completed' are once per organization.
      .values({ org_id: orgId, kind: 'failed', error_code: 'refund:api_error' })
      .execute(),
  // A certificate's reading and a person's confirmation of it (decision 0109).
  certificate_readings: makeCertificateReading,
  certificate_details: async (tx, orgId) =>
    tx
      .insertInto('certificate_details')
      .values({
        org_id: orgId,
        reading_id: await makeCertificateReading(tx, orgId),
        details: JSON.stringify({ insured: { value: 'Made-up Mechanical LLC', as: 'read' } }),
        confirmed_by: 'staff',
        user_id: await makeUser(tx, orgId),
      })
      .execute(),
  // Counts only (decision 0108): no file, reply, name or value read.
  ai_usage: async (tx, orgId) =>
    tx
      .insertInto('ai_usage')
      .values({
        org_id: orgId,
        location_id: await makeLocation(tx, orgId),
        feature: 'coi_reading',
        model: 'fake-model',
        input_tokens: 1200,
        output_tokens: 150,
        estimated_cost_usd: '0.003900',
        outcome: 'read',
        duration_ms: 2100,
      })
      .execute(),
  check_in_counts: async (tx, orgId) =>
    tx
      .insertInto('check_in_counts')
      .values({
        org_id: orgId,
        location_id: await makeLocation(tx, orgId),
        day: '2026-12-01',
        started: 3,
        finished: 2,
      })
      .execute(),
  review_asks: (tx, orgId) =>
    tx
      .insertInto('review_asks')
      .values({ org_id: orgId, dismissals: 1, hidden_until: new Date(Date.now() + 86_400_000) })
      .execute(),
  pack_baselines: (tx, orgId) =>
    tx
      .insertInto('pack_baselines')
      .values({ org_id: orgId, pack_id: 'starter', pack_version: 1, reason: 'backfill' })
      .execute(),
};
