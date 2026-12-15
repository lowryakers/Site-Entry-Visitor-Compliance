// The nightly records seal (decision 0082): one seal a whole day per site,
// chained, emailed to the owners; a changed past row breaks the chain from its
// day on; and every evidence table is in the seal unless reviewed out.
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { sealHash, sealsForWeek, verifySeals } from '../../src/domain/auditor.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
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
  return { orgId, ownerEmail, adminEmail, signatureId, signatureDay: dayIn(ZONE, signedAt) };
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
  // Which pack content a site started from (decision 0078): setup history.
  // The wording visitors sign is sealed as agreement_revisions.
  pack_baselines: 'setup history; signed wording is sealed as revisions',
  // The seals themselves.
  record_seals: 'the seal itself',
};

describe('what the seal covers', () => {
  it('every append-only table is sealed or reviewed out, and each sealed one changes its day', async () => {
    const { rows } = await admin.query<{ table: TenantTable }>(`
      SELECT DISTINCT c.relname AS table
        FROM pg_trigger t
        JOIN pg_class c ON c.oid = t.tgrelid
        JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
        JOIN pg_proc p ON p.oid = t.tgfoid AND p.proname = 'forbid_mutation'
       ORDER BY 1`);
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
  });
});
