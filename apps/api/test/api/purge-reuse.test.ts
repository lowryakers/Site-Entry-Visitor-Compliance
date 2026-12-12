// The nightly purge and agreement reuse (decisions 0021, 0035): a visit past
// its site's period is kept while a kept visit relies on one of its signatures,
// and the purge never fails on a reuse row. In a database of this file's own,
// so no other file's rows are present.
import type pg from 'pg';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
import { makeDocument, makeRevision, makeVisit } from '../support/factories.ts';
import { isolatedDatabase } from '../support/isolated.ts';

isolatedDatabase('purge_reuse');

let db: Database;
let admin: pg.Client;
beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
});
afterAll(async () => {
  await admin.end();
  await db.destroy();
});

const purge = async (conn: Database = db) =>
  (await sql<{ n: number }>`SELECT app.purge_expired_records() AS n`.execute(conn)).rows[0]?.n ?? 0;

/** A closed visit, signed out an hour after it began. */
const visit = (orgId: string) =>
  withTenant(db, orgId, async (tx) => {
    const id = await makeVisit(tx, orgId);
    await tx
      .updateTable('visits')
      .set({ signed_out_at: sql`now()`, signed_out_method: 'self' })
      .where('id', '=', id)
      .execute();
    return id;
  });

/** A signature on a visit, of its own revision; returns its id and revision. */
const sign = (orgId: string, visitId: string) =>
  withTenant(db, orgId, async (tx) => {
    const revision = await makeRevision(tx, orgId);
    const row = await tx
      .insertInto('signatures')
      .values({
        org_id: orgId,
        visit_id: visitId,
        agreement_revision_id: revision,
        language: 'en',
        signed_name: 'Ana Ruiz',
        method: 'typed',
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return { id: row.id, revision };
  });

/** A visit covered by an earlier signature (agreement reuse, decision 0035). */
const reuse = (orgId: string, visitId: string, signature: { id: string; revision: string }) =>
  withTenant(db, orgId, (tx) =>
    tx
      .insertInto('signature_reuses')
      .values({
        org_id: orgId,
        visit_id: visitId,
        signature_id: signature.id,
        agreement_revision_id: signature.revision,
        reuse_rule: 'months',
        reuse_months: 12,
      })
      .execute(),
  );

/** Moves visits back by years (test set-up only: the app never backdates). */
async function age(ids: string[], years: number, conn: pg.Client = admin) {
  await conn.query('SET session_replication_role = replica');
  await conn.query(
    `UPDATE visits SET signed_in_at = now() - make_interval(years => $2),
            signed_out_at = now() - make_interval(years => $2) + interval '1 hour'
      WHERE id = ANY($1)`,
    [ids, years],
  );
  await conn.query('SET session_replication_role = DEFAULT');
}

const exists = async (table: string, ids: string[]) =>
  (await admin.query<{ id: string }>(`SELECT id FROM ${table} WHERE id = ANY($1)`, [ids])).rows.map(
    (r) => r.id,
  );

describe('purge and agreement reuse', () => {
  it('a visit that turns past mid-purge never makes the purge fail (repro)', async () => {
    // Z signed, A (inside the period) reused Z's signature, X is past with a
    // document link. The purge is held on X's link (after it has removed the
    // past visits' reuse rows); meanwhile A turns past. On the purge as of
    // 0019 the next statement recomputes "expired" with A in it and deletes
    // Z's signature while A's reuse row, kept by the first statement, still
    // points at it.
    const orgId = await createOrg(db, 'Repro Co');
    const z = await visit(orgId);
    const a = await visit(orgId);
    const x = await visit(orgId);
    const sz = await sign(orgId, z);
    await reuse(orgId, a, sz);
    const document = await withTenant(db, orgId, (tx) => makeDocument(tx, orgId));
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('visit_documents')
        .values({ org_id: orgId, visit_id: x, document_id: document, current: true })
        .execute(),
    );
    await age([z, x], 3);

    const other = await adminClient();
    try {
      await other.query('BEGIN');
      await other.query('SELECT 1 FROM visit_documents WHERE visit_id = $1 FOR UPDATE', [x]);
      const purging = purge().then(
        (n) => ({ ok: true as const, n }),
        (err: unknown) => ({ ok: false as const, err }),
      );
      // Wait until the purge is waiting on that row.
      for (let i = 0; i < 100; i++) {
        const waiting = await admin.query(
          `SELECT 1 FROM pg_stat_activity
            WHERE wait_event_type = 'Lock' AND query LIKE '%purge_expired_records%'`,
        );
        if (waiting.rowCount) break;
        await new Promise((r) => setTimeout(r, 50));
      }
      await age([a], 3, other);
      await other.query('COMMIT');
      const result = await purging;
      if (!result.ok) throw result.err;
    } finally {
      await other.end();
    }

    // X went; Z and A are past now and go on the next run, together.
    expect(await exists('visits', [x])).toEqual([]);
    await purge();
    expect(await exists('visits', [z, a])).toEqual([]);
    expect(await exists('signatures', [sz.id])).toEqual([]);
  });

  it('chain: B relies on A, A relies on Z; Z and A are kept while B is, then all go in one run', async () => {
    const orgId = await createOrg(db, 'Chain Co');
    const z = await visit(orgId);
    const a = await visit(orgId);
    const b = await visit(orgId);
    const sz = await sign(orgId, z);
    await reuse(orgId, a, sz);
    const sa = await sign(orgId, a);
    await reuse(orgId, b, sa);
    await age([z, a], 3);
    await purge();
    expect((await exists('visits', [z, a, b])).sort()).toEqual([z, a, b].sort());
    await age([b], 3);
    await purge();
    expect(await exists('visits', [z, a, b])).toEqual([]);
    expect(await exists('signatures', [sz.id, sa.id])).toEqual([]);
  });

  it('A and B both reuse Z: while B is kept, Z is kept and A (relied on by nobody) goes', async () => {
    const orgId = await createOrg(db, 'Fan Co');
    const z = await visit(orgId);
    const a = await visit(orgId);
    const b = await visit(orgId);
    const sz = await sign(orgId, z);
    await reuse(orgId, a, sz);
    await reuse(orgId, b, sz);
    await age([z, a], 3);
    await purge();
    expect((await exists('visits', [z, a, b])).sort()).toEqual([z, b].sort());
    expect(await exists('signatures', [sz.id])).toEqual([sz.id]);
    await age([b], 3);
    await purge();
    expect(await exists('visits', [z, a, b])).toEqual([]);
  });

  it('nothing expired is a no-op, and a second run right after a first deletes nothing more', async () => {
    const orgId = await createOrg(db, 'Quiet Co');
    const kept = await visit(orgId);
    const old = await visit(orgId);
    await age([old], 3);
    const counts = async () =>
      (
        await admin.query<{ n: number }>(
          `SELECT (SELECT count(*) FROM visits) + (SELECT count(*) FROM signatures)
                + (SELECT count(*) FROM signature_reuses) + (SELECT count(*) FROM people)
                + (SELECT count(*) FROM documents) AS n`,
        )
      ).rows[0]?.n;
    await purge();
    expect(await exists('visits', [kept, old])).toEqual([kept]);
    const after = await counts();
    expect(await purge()).toBe(0);
    expect(await counts()).toBe(after);
  });
});
