// The nightly records seal (decision 0082): one seal a whole day per site,
// chained, emailed to the owners; a changed past row breaks the chain from its
// day on; and every evidence table is in the seal unless reviewed out.
import { readFileSync } from 'node:fs';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { sealHash, sealsForWeek, verifySeals } from '../../src/domain/auditor.ts';
import { recordInviteArrival } from '../../src/domain/invites.ts';
import { adminClient, createOrg, ownerClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES, makeRevision, makeVisit, type TenantTable } from '../support/factories.ts';
import { isolatedDatabase } from '../support/isolated.ts';

isolatedDatabase('record_seals');

let db: Database;
let admin: pg.Client;
beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
});
afterAll(async () => {
  await db.destroy();
  await admin.end();
});

const ZONE = 'America/Denver';
const dayIn = (zone: string, at: Date) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(at);
const ago = (days: number) => new Date(Date.now() - days * 86_400_000);

interface Site {
  orgId: string;
  ownerEmail: string;
  adminEmail: string;
  signatureId: string;
  signatureDay: string;
}

/** A site made six days ago, with a signature and audit entries on past days. */
async function siteWithHistory(name: string): Promise<Site> {
  const orgId = await createOrg(db, name);
  const ownerEmail = `owner-${name.replace(/\W/g, '').toLowerCase()}@example.com`;
  const adminEmail = `admin-${name.replace(/\W/g, '').toLowerCase()}@example.com`;
  await admin.query(
    `UPDATE organizations SET created_at = now() - interval '6 days' WHERE id = $1`,
    [orgId],
  );
  const signedAt = ago(3);
  const signatureId = await withTenant(db, orgId, async (tx) => {
    await tx
      .insertInto('locations')
      .values({ org_id: orgId, name: 'Plant', timezone: ZONE, created_at: ago(6) })
      .execute();
    await tx
      .insertInto('users')
      .values([
        { org_id: orgId, email: ownerEmail, name: 'Olga Owner', role: 'owner' },
        { org_id: orgId, email: adminEmail, name: 'Adam Admin', role: 'admin' },
      ])
      .execute();
    for (const days of [5, 4, 2])
      await tx
        .insertInto('audit_log')
        .values({
          org_id: orgId,
          actor_type: 'system',
          action: 'test.event',
          occurred_at: ago(days),
          data: JSON.stringify({ days }),
        })
        .execute();
    const signature = await tx
      .insertInto('signatures')
      .values({
        org_id: orgId,
        visit_id: await makeVisit(tx, orgId),
        agreement_revision_id: await makeRevision(tx, orgId),
        language: 'en',
        signed_name: 'Ana Ruiz',
        method: 'typed',
        signed_at: signedAt,
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return signature.id;
  });
  // Written on the days they name, as they would have been: the database
  // stamps every sealed row with the time it was written (0082, December 15).
  await recordedAsDated(orgId);
  return { orgId, ownerEmail, adminEmail, signatureId, signatureDay: dayIn(ZONE, signedAt) };
}

/** Test history only: each sealed row recorded at its own time, as if written then. */
async function recordedAsDated(orgId: string): Promise<void> {
  await tamper('UPDATE audit_log SET recorded_at = occurred_at WHERE org_id = $1', [orgId]);
  await tamper('UPDATE signatures SET recorded_at = signed_at WHERE org_id = $1', [orgId]);
}

const sealAll = async () =>
  (await sql<{ n: number }>`SELECT app.seal_records() AS n`.execute(db)).rows[0]?.n ?? 0;

async function sealsOf(orgId: string) {
  const { rows } = await admin.query<{
    id: string;
    day: string;
    timezone: string;
    evidence_rows: number;
    digest: string;
    previous_seal_id: string | null;
    previous_hash: string | null;
    hash: string;
  }>(
    `SELECT id, day::text AS day, timezone, evidence_rows, digest, previous_seal_id,
            previous_hash, hash
       FROM record_seals WHERE org_id = $1 ORDER BY day`,
    [orgId],
  );
  return rows;
}

const digestOf = async (orgId: string, day: string, zone: string) =>
  (
    await admin.query<{ digest: string; evidence_rows: number }>(
      `SELECT * FROM app.evidence_digest($1, $2::date, $3)`,
      [orgId, day, zone],
    )
  ).rows[0];

const verify = (orgId: string, from: string, to: string) =>
  withTenant(db, orgId, (tx) => verifySeals(tx, { from, to }));

/** Changes a row as only someone with the database itself could: no triggers, no policies. */
async function tamper(statement: string, params: unknown[]): Promise<void> {
  await admin.query('BEGIN');
  try {
    await admin.query('SET LOCAL session_replication_role = replica');
    await admin.query(statement, params);
    await admin.query('COMMIT');
  } catch (e) {
    await admin.query('ROLLBACK');
    throw e;
  }
}

describe('the nightly seal', () => {
  let site: Site;
  beforeAll(async () => {
    site = await siteWithHistory('Seal Foods');
    await sealAll();
  });

  it('seals each whole day from the site’s first, chained, in the site’s zone', async () => {
    const seals = await sealsOf(site.orgId);
    const yesterday = dayIn(ZONE, new Date(Date.now() - 3_600_000 - 86_400_000));
    expect(seals[0]?.day).toBe(dayIn(ZONE, ago(6)));
    expect(seals.at(-1)?.day).toBe(yesterday);
    let previous: (typeof seals)[number] | undefined;
    for (const s of seals) {
      expect(s.timezone).toBe(ZONE);
      if (previous) {
        expect(Date.parse(s.day) - Date.parse(previous.day)).toBe(86_400_000);
        expect(s.previous_seal_id).toBe(previous.id);
        expect(s.previous_hash).toBe(previous.hash);
      } else expect(s.previous_hash).toBeNull();
      // The formula written in the migration and the decision, worked out here on its own.
      expect(sealHash(s.previous_hash, s.day, s.timezone, s.evidence_rows, s.digest)).toBe(s.hash);
      expect(await digestOf(site.orgId, s.day, s.timezone)).toEqual({
        digest: s.digest,
        evidence_rows: s.evidence_rows,
      });
      previous = s;
    }
    const signed = seals.find((s) => s.day === site.signatureDay);
    expect(signed?.evidence_rows).toBeGreaterThanOrEqual(1);
  });

  it('sends no email: the owners get the week’s seals in their weekly email', async () => {
    const count = async () =>
      Number(
        (await admin.query<{ n: string }>('SELECT count(*) AS n FROM outbound_emails')).rows[0]?.n,
      );
    const before = await count();
    // A new site with days to seal, so the run below does seal something.
    const fresh = await siteWithHistory('Quiet Foods');
    expect(await sealAll()).toBeGreaterThan(0);
    expect((await sealsOf(fresh.orgId)).length).toBeGreaterThan(0);
    expect(await count()).toBe(before);
    // Run again: nothing new to seal, and still nothing sent.
    expect(await sealAll()).toBe(0);
    expect(await count()).toBe(before);
  });

  it('gives a site’s seals for a week, oldest first, for the weekly email', async () => {
    const seals = await sealsOf(site.orgId);
    const first = seals[0]?.day ?? '';
    const week = (start: string) =>
      withTenant(db, site.orgId, (tx) => sealsForWeek(tx, site.orgId, start));
    expect(await week(first)).toEqual(seals.slice(0, 7).map((s) => ({ day: s.day, hash: s.hash })));
    // The week before the first seal: nothing.
    const before = new Date(Date.parse(`${first}T00:00:00Z`) - 7 * 86_400_000)
      .toISOString()
      .slice(0, 10);
    expect(await week(before)).toEqual([]);
    // Another site's seals are never in it, even when asked by id.
    const other = await siteWithHistory('Other Week Foods');
    await sealAll();
    expect(await withTenant(db, site.orgId, (tx) => sealsForWeek(tx, other.orgId, first))).toEqual(
      [],
    );
  });

  it('never seals the demo site, whose records are wiped every night', async () => {
    // The demo has no users (decision 0049): a site with a past and nobody on it.
    const orgId = await createOrg(db, 'Demo Seal');
    await sql`SELECT app.mark_demo_organization(${orgId}::uuid)`.execute(db);
    await admin.query(
      `UPDATE organizations SET created_at = now() - interval '6 days' WHERE id = $1`,
      [orgId],
    );
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('audit_log')
        .values({ org_id: orgId, actor_type: 'system', action: 'test.event', occurred_at: ago(3) })
        .execute(),
    );
    await sealAll();
    expect(await sealsOf(orgId)).toEqual([]);
  });
});

describe('checking the chain', () => {
  it('holds while nothing changes, and a changed past row breaks it from its day on', async () => {
    const site = await siteWithHistory('Tamper Foods');
    await sealAll();
    const seals = await sealsOf(site.orgId);
    const first = seals[0]?.day ?? '';
    const last = seals.at(-1)?.day ?? '';
    expect(await verify(site.orgId, first, last)).toMatchObject({
      checked: seals.length,
      broken: [],
      pastPeriod: 0,
    });

    await tamper('UPDATE signatures SET signed_name = $2 WHERE id = $1', [
      site.signatureId,
      'Someone Else',
    ]);
    const after = seals.filter((s) => s.day >= site.signatureDay).map((s) => s.day);
    expect(after).toContain(last);
    expect((await verify(site.orgId, first, last)).broken).toEqual(after);
    // The check answers for its range: a range after the change still matches.
    expect((await verify(site.orgId, last, last)).broken).toEqual([]);
  });

  it('a seal changed to match changed records breaks its link to the next', async () => {
    const site = await siteWithHistory('Rewrite Foods');
    await sealAll();
    const seals = await sealsOf(site.orgId);
    const target = seals.find((s) => s.day === site.signatureDay);
    if (!target) throw new Error('no seal on the signature’s day');
    await tamper('UPDATE signatures SET signed_name = $2 WHERE id = $1', [
      site.signatureId,
      'Someone Else',
    ]);
    // Rewrite that day's seal to fit: the next seal still names the old hash.
    const now = await digestOf(site.orgId, target.day, target.timezone);
    if (!now) throw new Error('no digest');
    const hash = sealHash(
      target.previous_hash,
      target.day,
      target.timezone,
      now.evidence_rows,
      now.digest,
    );
    await tamper(
      'UPDATE record_seals SET digest = $2, evidence_rows = $3, hash = $4 WHERE id = $1',
      [target.id, now.digest, now.evidence_rows, hash],
    );
    const broken = (await verify(site.orgId, seals[0]?.day ?? '', seals.at(-1)?.day ?? '')).broken;
    expect(broken[0]).toBe(seals[seals.indexOf(target) + 1]?.day);
  });
});

// A row can reach the database after the day its own times name has been
// sealed: a signature made on an invite page and copied in at the gate keeps
// the time the visitor signed (decision 0088). A sealed day takes its rows by
// when the server wrote them (0082, December 15 addendum), so the copy lands
// on the day it arrived and the day it was signed still checks.
describe('rows written after their day is sealed', () => {
  it('an invite signed on a sealed day and used at the gate later breaks nothing', async () => {
    const site = await siteWithHistory('Invite Foods');
    const signedAt = ago(2);
    const signedDay = dayIn(ZONE, signedAt);
    const { inviteId, visitId, entry } = await withTenant(db, site.orgId, async (tx) => {
      const visitId = await makeVisit(tx, site.orgId);
      const visit = await tx
        .selectFrom('visits')
        .select(['location_id', 'entry_point_id', 'visitor_type_id'])
        .where('id', '=', visitId)
        .executeTakeFirstOrThrow();
      const invite = await tx
        .insertInto('invites')
        .values({
          org_id: site.orgId,
          location_id: visit.location_id,
          visitor_type_id: visit.visitor_type_id,
          first_name: 'Ana',
          last_name: 'Ruiz',
          email: 'ana@example.com',
          visit_on: dayIn(ZONE, new Date()),
          language: 'en',
          token_hash: 'a'.repeat(64),
          invited_by: (await tx.selectFrom('users').select('id').executeTakeFirstOrThrow()).id,
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('invite_signatures')
        .values({
          org_id: site.orgId,
          invite_id: invite.id,
          agreement_revision_id: await makeRevision(tx, site.orgId),
          language: 'en',
          signed_name: 'Ana Ruiz',
          method: 'typed',
          signed_at: signedAt,
        })
        .execute();
      const entry = {
        orgId: site.orgId,
        locationId: visit.location_id,
        entryPointId: visit.entry_point_id,
        demo: false,
      };
      return { inviteId: invite.id, visitId, entry };
    });

    // The night after the visitor signed: that day is sealed.
    await sealAll();
    const before = await sealsOf(site.orgId);
    expect(before.map((s) => s.day)).toContain(signedDay);
    const first = before[0]?.day ?? '';
    const last = before.at(-1)?.day ?? '';
    expect((await verify(site.orgId, first, last)).broken).toEqual([]);

    // The visitor arrives today and the gate copies the invite's signature.
    await withTenant(db, site.orgId, async (tx) => {
      const signatures = await tx
        .selectFrom('invite_signatures')
        .selectAll()
        .select(sql<string>`''`.as('signed_on'))
        .where('invite_id', '=', inviteId)
        .execute();
      await recordInviteArrival(tx, entry, visitId, { inviteId, signatures });
    });
    const copied = await admin.query<{ signed_at: Date }>(
      'SELECT signed_at FROM signatures WHERE visit_id = $1 AND signed_before_arrival',
      [visitId],
    );
    // Still the time the visitor signed: that is the evidence.
    expect(copied.rows.map((r) => r.signed_at.toISOString())).toEqual([signedAt.toISOString()]);

    // Every sealed day still checks, the signed day included.
    expect((await verify(site.orgId, first, last)).broken).toEqual([]);
    // The copy is sealed the night it arrived: in today's digest.
    const today = dayIn(ZONE, new Date());
    const withCopy = await digestOf(site.orgId, today, ZONE);
    await tamper('DELETE FROM signatures WHERE visit_id = $1 AND signed_before_arrival', [visitId]);
    expect((await digestOf(site.orgId, today, ZONE))?.digest).not.toBe(withCopy?.digest);
  });
});

// Every append-only table (CLAUDE.md rule 2) is in the seal, or here with the
// reason it is not. A table made append-only later fails until it is one or
// the other.
const NOT_SEALED: Partial<Record<TenantTable, string>> = {
  // Stripe's own record of a site's subscription, not a record of the site.
  billing_events: 'billing, not site records',
  // Bills of lading on bookings that never arrived go after 90 days (decision
  // 0047), well inside the record period: sealing them would break the chain.
  booking_files: 'removed after 90 days by design',
  // Which reminder emails were sent: Entrisa's bookkeeping, not evidence.
  document_notices: 'reminder bookkeeping',
  // What a visitor signed on an invite page (decision 0088): an unused invite's
  // go after 90 days, inside the record period, so sealing them would break
  // the chain. A used invite's are copied into the visit's own signatures,
  // which are sealed.
  invite_signatures: 'removed after 90 days unless used; used ones are sealed as signatures',
  // A safety video watched on an invite page (decision 0089): as
  // invite_signatures. A used invite's watch is copied into the visit's own
  // watch (visit_video_watches), which is sealed.
  invite_video_watches: 'removed after 90 days unless used; used ones are sealed as visit watches',
  // The account owner's acceptance of Entrisa's terms, not a site record.
  legal_acceptances: 'account terms, not site records',
  // The 60-day refund's steps (decision 0080): billing, like billing_events.
  guarantee_refund_events: 'billing, not site records',
  // Referral credits in Stripe (decision 0098): billing, like billing_events.
  referral_credits: 'billing, not site records',
  // Which pack content a site started from (decision 0078): setup history.
  // The wording visitors sign is sealed as agreement_revisions.
  pack_baselines: 'setup history; signed wording is sealed as revisions',
  // Reading a paper sheet's names (decision 0110): a typed copy the site
  // confirmed, not evidence. The sheet's file fingerprint is sealed
  // (paper_sheets), and each confirmation's count is sealed in the audit log.
  // The rows go with their sheet; a seal over them would read that lawful
  // purge as tampering when they were confirmed after the sheet was added.
  paper_sheet_readings: 'a proposal to check, not a record; goes with its sheet',
  paper_sheet_confirmations:
    'a typed copy, not evidence; sealed as audit entries; goes with its sheet',
  paper_sheet_rows: 'a typed copy, not evidence; sealed as audit entries; goes with its sheet',
  // The seals themselves.
  record_seals: 'the seal itself',
};

/** Every append-only table (CLAUDE.md rule 2): each with a forbid_mutation trigger. */
async function appendOnlyTables(): Promise<{ table: TenantTable }[]> {
  const { rows } = await admin.query<{ table: TenantTable }>(`
    SELECT DISTINCT c.relname AS table
      FROM pg_trigger t
      JOIN pg_class c ON c.oid = t.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      JOIN pg_proc p ON p.oid = t.tgfoid AND p.proname = 'forbid_mutation'
     ORDER BY 1`);
  return rows;
}

const INSUFFICIENT_PRIVILEGE = '42501';

/** The app's role and the login the API connects as, which is a member of it. */
async function runtimeRoles(): Promise<[string, string]> {
  const { rows } = await sql<{ login: string }>`SELECT current_user AS login`.execute(db);
  const login = rows[0]?.login;
  if (!login || login === 'app_runtime') throw new Error('expected the API’s own login');
  return ['app_runtime', login];
}

/** The append-only tables the seal covers: the list above, less those reviewed out. */
const sealedTables = async () =>
  (await appendOnlyTables()).filter(({ table }) => !(table in NOT_SEALED));

describe('what the seal covers', () => {
  it('every append-only table is sealed or reviewed out, and each sealed one changes its day', async () => {
    const rows = await appendOnlyTables();
    expect(rows.length).toBeGreaterThan(5);
    const today = dayIn('UTC', new Date());
    for (const { table } of rows) {
      const orgId = await createOrg(db, `Covers ${table}`);
      await withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId));
      // Today's digest with the table's rows, and without them (rolled back).
      await admin.query('BEGIN');
      let changed: boolean;
      try {
        const before = await digestOf(orgId, today, 'UTC');
        await admin.query('SET LOCAL session_replication_role = replica');
        await admin.query(`DELETE FROM ${table} WHERE org_id = $1`, [orgId]);
        const without = await digestOf(orgId, today, 'UTC');
        changed = before?.digest !== without?.digest;
      } finally {
        await admin.query('ROLLBACK');
      }
      expect({ table, sealed: changed }).toEqual({ table, sealed: !(table in NOT_SEALED) });
    }
    // A sealed table is guarded twice (0082, December 15): its trigger, and
    // no UPDATE or DELETE privilege for the app's role, nor for its login. A
    // table sealed later fails here until its migration revokes them too.
    const roles = await runtimeRoles();
    const { rows: privileges } = await admin.query<{
      table: string;
      role: string;
      update: boolean;
      delete: boolean;
    }>(
      `SELECT t.name AS table, r.name AS role,
              has_table_privilege(r.name, t.name, 'UPDATE')
                OR has_any_column_privilege(r.name, t.name, 'UPDATE') AS update,
              has_table_privilege(r.name, t.name, 'DELETE') AS delete
         FROM unnest($1::text[]) AS t(name), unnest($2::text[]) AS r(name)
        ORDER BY 1, 2`,
      [(await sealedTables()).map(({ table }) => `public.${table}`), roles],
    );
    expect(privileges.length).toBe((await sealedTables()).length * roles.length);
    for (const row of privileges)
      expect(row).toEqual({ table: row.table, role: row.role, update: false, delete: false });
  });

  // The privilege is a guard of its own, not a second name for the trigger:
  // with the trigger gone, the app is still refused.
  it('the app’s role cannot update a sealed table even without the trigger', async () => {
    const tables = await sealedTables();
    expect(tables.length).toBeGreaterThan(3);
    const [, login] = await runtimeRoles();
    for (const { table } of tables) {
      const orgId = await createOrg(db, `Unguarded ${table}`);
      await withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId));
      const attempt = async (statement: string) => {
        await admin.query('SAVEPOINT attempt');
        const code = await sqlstateOf(() => admin.query(statement, [orgId]));
        await admin.query('ROLLBACK TO SAVEPOINT attempt');
        return code;
      };
      await admin.query('BEGIN');
      try {
        await admin.query(`DROP TRIGGER append_only_rows ON ${table}`);
        await admin.query(`SET LOCAL ROLE ${login}`);
        await admin.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
        const update = await attempt(
          `UPDATE ${table} SET recorded_at = now() - interval '30 days' WHERE org_id = $1`,
        );
        const remove = await attempt(`DELETE FROM ${table} WHERE org_id = $1`);
        expect({ table, update, remove }).toEqual({
          table,
          update: INSUFFICIENT_PRIVILEGE,
          remove: INSUFFICIENT_PRIVILEGE,
        });
      } finally {
        await admin.query('ROLLBACK');
      }
    }
  });

  // A sealed table's day is the server's write time (0082, December 15): a row
  // carrying a client's clock or an earlier time (an invite signed days ago, a
  // tablet's offline sign-in) must not land in a day that may be sealed. So
  // every sealed table, including one added later, has recorded_at stamped by
  // the database, and a row's own times cannot move it out of the day it was
  // written.
  it('every sealed table takes its day from the server’s write time, never a time the row carries', async () => {
    const { rows } = await admin.query<{ table: TenantTable; stamped: boolean; typed: boolean }>(`
      SELECT c.relname AS table,
             EXISTS (SELECT 1 FROM pg_trigger s JOIN pg_proc sp ON sp.oid = s.tgfoid
                      JOIN pg_namespace sn ON sn.oid = sp.pronamespace
                     WHERE s.tgrelid = c.oid AND sn.nspname = 'app'
                       AND sp.proname = 'stamp_recorded_at' AND NOT s.tgisinternal
                       AND s.tgenabled = 'O'
                       -- BEFORE INSERT, FOR EACH ROW
                       AND (s.tgtype & 1) = 1 AND (s.tgtype & 2) = 2 AND (s.tgtype & 4) = 4) AS stamped,
             EXISTS (SELECT 1 FROM pg_attribute a
                     WHERE a.attrelid = c.oid AND a.attname = 'recorded_at' AND NOT a.attisdropped
                       AND a.atttypid = 'timestamptz'::regtype) AS typed
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
       WHERE EXISTS (SELECT 1 FROM pg_trigger t JOIN pg_proc p ON p.oid = t.tgfoid
                      WHERE t.tgrelid = c.oid AND p.proname = 'forbid_mutation')
       ORDER BY 1`);
    const sealed = rows.filter((r) => !(r.table in NOT_SEALED));
    expect(sealed.length).toBeGreaterThan(3);
    const today = dayIn('UTC', new Date());
    const past = new Date(Date.now() - 30 * 86_400_000).toISOString();
    const { rows: timeColumns } = await admin.query<{ name: string; cols: string[] }>(`
      SELECT c.relname AS name, array_agg(a.attname::text ORDER BY a.attnum) AS cols
        FROM pg_class c
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum > 0 AND NOT a.attisdropped
       WHERE c.relkind = 'r' AND a.attname <> 'recorded_at'
         AND a.atttypid IN ('timestamptz'::regtype, 'timestamp'::regtype, 'date'::regtype)
         AND EXISTS (SELECT 1 FROM pg_attribute o WHERE o.attrelid = c.oid AND o.attname = 'org_id')
       GROUP BY c.relname`);
    for (const { table, stamped, typed } of sealed) {
      expect({ table, stamped, typed }).toEqual({ table, stamped: true, typed: true });
      const orgId = await createOrg(db, `Write time ${table}`);
      await withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId));
      await admin.query('BEGIN');
      try {
        await admin.query('SET LOCAL session_replication_role = replica');
        // Every time the site's rows carry (this table's and any it joins,
        // such as the visit a document was given at) set a month back, as a
        // client's clock or an earlier signature could. Only recorded_at stays.
        for (const { name, cols } of timeColumns) {
          await admin.query('SAVEPOINT backdate');
          try {
            await admin.query(
              `UPDATE ${name} SET ${cols
                .map((c) => `"${c}" = CASE WHEN "${c}" IS NULL THEN NULL ELSE $2::timestamptz END`)
                .join(', ')} WHERE org_id = $1`,
              [orgId, past],
            );
          } catch (e) {
            // A check between two times of another table: leave that one.
            await admin.query('ROLLBACK TO SAVEPOINT backdate');
            if (name === table) throw e;
          }
        }
        const before = await digestOf(orgId, today, 'UTC');
        await admin.query(`DELETE FROM ${table} WHERE org_id = $1`, [orgId]);
        const without = await digestOf(orgId, today, 'UTC');
        expect({ table, inToday: before?.digest !== without?.digest }).toEqual({
          table,
          inToday: true,
        });
      } finally {
        await admin.query('ROLLBACK');
      }
    }
  });

  // The site's zone sets a day's bounds for recorded_at, as it did for the
  // times before it: 11:30 PM in Denver on December 10 is 06:30 UTC on
  // December 11, and belongs to December 10 there.
  it('a row recorded at 11:30 PM at the site is in that local day, not the next', async () => {
    const tables = await sealedTables();
    expect(tables.length).toBeGreaterThan(3);
    const lateEvening = '2026-12-10T23:30:00-07:00';
    expect(new Date(lateEvening).toISOString()).toBe('2026-12-11T06:30:00.000Z');
    for (const { table } of tables) {
      const orgId = await createOrg(db, `Late ${table}`);
      await withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId));
      await admin.query('BEGIN');
      try {
        // now() cannot be set for the trigger: the row is written, then its
        // recorded_at moved to the moment under test.
        await admin.query('SET LOCAL session_replication_role = replica');
        await admin.query(`UPDATE ${table} SET recorded_at = $2 WHERE org_id = $1`, [
          orgId,
          lateEvening,
        ]);
        const before = {
          dec10: await digestOf(orgId, '2026-12-10', ZONE),
          dec11: await digestOf(orgId, '2026-12-11', ZONE),
        };
        await admin.query(`DELETE FROM ${table} WHERE org_id = $1`, [orgId]);
        const after = {
          dec10: await digestOf(orgId, '2026-12-10', ZONE),
          dec11: await digestOf(orgId, '2026-12-11', ZONE),
        };
        expect({
          table,
          inDec10: before.dec10?.digest !== after.dec10?.digest,
          inDec11: before.dec11?.digest !== after.dec11?.digest,
        }).toEqual({ table, inDec10: true, inDec11: false });
      } finally {
        await admin.query('ROLLBACK');
      }
    }
  });

  // recorded_at places a row in its day, so it can no more be changed than
  // the row itself: not by the app, and not by the tables' owner.
  it('recorded_at cannot be changed on any sealed table, by the app or the owner', async () => {
    const tables = await sealedTables();
    expect(tables.length).toBeGreaterThan(3);
    const owner = await ownerClient();
    try {
      for (const { table } of tables) {
        const orgId = await createOrg(db, `Fixed ${table}`);
        await withTenant(db, orgId, (tx) => FACTORIES[table](tx, orgId));
        const recorded = async () =>
          (
            await admin.query<{ at: string | null }>(
              `SELECT recorded_at::text AS at FROM ${table} WHERE org_id = $1`,
              [orgId],
            )
          ).rows.map((r) => r.at);
        const original = await recorded();
        expect(original.length).toBeGreaterThan(0);
        expect(original).not.toContain(null);

        const asApp = await sqlstateOf(() =>
          withTenant(db, orgId, (tx) =>
            sql`UPDATE ${sql.table(table)} SET recorded_at = now() - interval '30 days'`.execute(
              tx,
            ),
          ),
        );
        await owner.query('BEGIN');
        const asOwner = await sqlstateOf(async () => {
          await owner.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
          await owner.query(
            `UPDATE ${table} SET recorded_at = now() - interval '30 days' WHERE org_id = $1`,
            [orgId],
          );
        });
        await owner.query(asOwner ? 'ROLLBACK' : 'COMMIT');

        // Refused, not merely matching no row: forced row-level security
        // would otherwise hide a silent no-op.
        expect({ table, asApp: asApp !== null, asOwner }).toEqual({
          table,
          asApp: true,
          asOwner: 'SEA01',
        });
        expect({ table, recorded: await recorded() }).toEqual({ table, recorded: original });
      }
    } finally {
      await owner.end();
    }
  });

  it('a time given in the insert is overwritten with the server’s', async () => {
    const orgId = await createOrg(db, 'Backdated Foods');
    const id = await withTenant(db, orgId, async (tx) => {
      const row = await tx
        .insertInto('audit_log')
        .values({
          org_id: orgId,
          actor_type: 'system',
          action: 'test.event',
          occurred_at: ago(10),
          recorded_at: ago(10),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      return row.id;
    });
    const { rows } = await admin.query<{ fresh: boolean }>(
      `SELECT recorded_at > now() - interval '1 minute' AS fresh FROM audit_log WHERE id = $1`,
      [id],
    );
    expect(rows[0]?.fresh).toBe(true);
  });
});

// Days sealed before migration 0046 must still check: for every row written
// before it (no recorded_at), the digest is the one 0039's formula gave. The
// 0039 function is read from its own migration file, so this compares against
// exactly what production sealed with.
describe('days sealed before the seal used write time', () => {
  it('give the same digest under 0039’s formula and today’s', async () => {
    const file = readFileSync(
      new URL('../../migrations/0039_auditor_links_and_seals.sql', import.meta.url),
      'utf8',
    );
    const original = file.match(/CREATE FUNCTION app\.evidence_digest\([\s\S]*?\n {2}\$\$;/)?.[0];
    if (!original) throw new Error('0039’s evidence_digest not found');
    await admin.query(original.replace('app.evidence_digest', 'pg_temp.evidence_digest_0039'));
    const site = await siteWithHistory('Legacy Foods');
    // A certificate given at sign-in, which 0039 dated by the visit.
    await withTenant(db, site.orgId, async (tx) => {
      const visit = await makeVisit(tx, site.orgId);
      const person = await tx
        .selectFrom('visits')
        .select('person_id')
        .where('id', '=', visit)
        .executeTakeFirstOrThrow();
      const doc = await tx
        .insertInto('documents')
        .values({
          org_id: site.orgId,
          person_id: person.person_id,
          kind: 'insurance',
          expires_on: '2030-01-01',
          content_type: 'application/pdf',
          data: Buffer.from('%PDF-1.4'),
          sha256: 'b'.repeat(64),
          token_hash: 'c'.repeat(64),
        })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('visit_documents')
        .values({ org_id: site.orgId, visit_id: visit, document_id: doc.id, current: true })
        .execute();
    });
    // Rows as written before 0046: no recorded_at.
    for (const table of [
      'agreement_revisions',
      'signatures',
      'signature_reuses',
      'documents',
      'visit_documents',
      'audit_log',
    ])
      await tamper(`UPDATE ${table} SET recorded_at = NULL WHERE org_id = $1`, [site.orgId]);
    const { rows } = await admin.query<{ day: string; same: boolean; n: number }>(
      `SELECT d::date::text AS day,
              (SELECT row(digest, evidence_rows) FROM app.evidence_digest($1, d::date, $2))
                = (SELECT row(digest, evidence_rows) FROM pg_temp.evidence_digest_0039($1, d::date, $2))
                AS same,
              (SELECT evidence_rows FROM pg_temp.evidence_digest_0039($1, d::date, $2)) AS n
         FROM generate_series(now()::date - 8, now()::date + 1, interval '1 day') d`,
      [site.orgId, ZONE],
    );
    expect(rows.reduce((sum, r) => sum + r.n, 0)).toBeGreaterThan(5);
    expect(rows.filter((r) => !r.same)).toEqual([]);
    await admin.query('DROP FUNCTION pg_temp.evidence_digest_0039(uuid, date, text)');
  });
});
