// The one permitted change to a document or bill of lading (decision 0058):
// app.move_to_storage, bytes out and key in, only with the row's own sha256 and
// a key of the row's own organization. Every other UPDATE is still refused, by
// the API and by the owner role, and the flag alone opens nothing.
import { createHash, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { adminClient, createOrg, ownerClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';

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

const bytes = Buffer.from('%PDF-1.7 a certificate');
const sha = createHash('sha256').update(bytes).digest('hex');

async function inlineDocument(orgId: string): Promise<string> {
  return withTenant(db, orgId, async (tx) => {
    const person = await tx
      .insertInto('people')
      .values({ org_id: orgId, first_name: 'A', last_name: 'B' })
      .returning('id')
      .executeTakeFirstOrThrow();
    const row = await tx
      .insertInto('documents')
      .values({
        org_id: orgId,
        person_id: person.id,
        kind: 'insurance',
        expires_on: '2030-01-01',
        content_type: 'application/pdf',
        data: bytes,
        sha256: sha,
        token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    return row.id;
  });
}

const move = (table: string, id: string, key: string, sha256: string) =>
  sql<{
    moved: boolean;
  }>`SELECT app.move_to_storage(${table}, ${id}::uuid, ${key}, ${sha256}) AS moved`.execute(db);

describe('app.move_to_storage', () => {
  it('moves with the matching sha256: bytes gone, key and size set, nothing else changed', async () => {
    const orgId = await createOrg(db);
    const id = await inlineDocument(orgId);
    const before = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('documents').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
    );
    const key = `${orgId}/${randomUUID()}`;
    expect((await move('documents', id, key, sha)).rows[0]?.moved).toBe(true);
    const after = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('documents').selectAll().where('id', '=', id).executeTakeFirstOrThrow(),
    );
    expect(after).toEqual({ ...before, data: null, storage_key: key, size_bytes: bytes.length });
    // Twice: nothing to do.
    expect((await move('documents', id, `${orgId}/${randomUUID()}`, sha)).rows[0]?.moved).toBe(
      false,
    );
  });

  it('refuses a different sha256, another organization’s key, and any other table', async () => {
    const orgId = await createOrg(db);
    const other = await createOrg(db);
    const id = await inlineDocument(orgId);
    expect(
      await sqlstateOf(() => move('documents', id, `${orgId}/${randomUUID()}`, '0'.repeat(64))),
    ).toBe('22023');
    expect(await sqlstateOf(() => move('documents', id, `${other}/${randomUUID()}`, sha))).toBe(
      '22023',
    );
    expect(await sqlstateOf(() => move('visits', id, `${orgId}/${randomUUID()}`, sha))).toBe(
      '22023',
    );
    // A key that is not a key: the table's own check refuses it.
    expect(await sqlstateOf(() => move('documents', id, `${orgId}/Jane-Doe.pdf`, sha))).toBe(
      '23514',
    );
    const row = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('documents')
        .select(['data', 'storage_key'])
        .where('id', '=', id)
        .executeTakeFirstOrThrow(),
    );
    expect(row.storage_key).toBeNull();
    expect(row.data).not.toBeNull();
  });

  it('works for a bill of lading too', async () => {
    const orgId = await createOrg(db);
    await withTenant(db, orgId, (tx) => FACTORIES.booking_files(tx, orgId));
    const file = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('booking_files').select(['id', 'sha256']).executeTakeFirstOrThrow(),
    );
    expect(
      (await move('booking_files', file.id, `${orgId}/${randomUUID()}`, file.sha256)).rows[0]
        ?.moved,
    ).toBe(true);
  });
});

describe('every other change is still refused', () => {
  it('the API cannot do the move itself, even with the flag set', async () => {
    const orgId = await createOrg(db);
    const id = await inlineDocument(orgId);
    const code = await sqlstateOf(() =>
      withTenant(db, orgId, async (tx) => {
        await sql`SELECT set_config('app.storage_move', 'on', true)`.execute(tx);
        await sql`UPDATE documents SET data = NULL, storage_key = ${`${orgId}/${randomUUID()}`}, size_bytes = ${bytes.length} WHERE id = ${id}`.execute(
          tx,
        );
      }),
    );
    // documents is sealed: the API's role holds no UPDATE on it (0082, December 15).
    expect(code).toBe('42501');
    // booking_files is not: there the trigger refuses the flag from the API.
    await withTenant(db, orgId, (tx) => FACTORIES.booking_files(tx, orgId));
    const file = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('booking_files').select('id').executeTakeFirstOrThrow(),
    );
    const fileCode = await sqlstateOf(() =>
      withTenant(db, orgId, async (tx) => {
        await sql`SELECT set_config('app.storage_move', 'on', true)`.execute(tx);
        await sql`UPDATE booking_files SET data = NULL, storage_key = ${`${orgId}/${randomUUID()}`}, size_bytes = size_bytes WHERE id = ${file.id}`.execute(
          tx,
        );
      }),
    );
    expect(fileCode).toBe('SEA01');
  });

  it('nor the owner role, nor a plain UPDATE or DELETE of any column', async () => {
    const orgId = await createOrg(db);
    const id = await inlineDocument(orgId);
    for (const statement of [
      `UPDATE documents SET expires_on = '2031-01-01' WHERE id = '${id}'`,
      `UPDATE documents SET sha256 = '${'1'.repeat(64)}' WHERE id = '${id}'`,
      `UPDATE documents SET data = NULL, storage_key = '${orgId}/${randomUUID()}', size_bytes = ${String(bytes.length)} WHERE id = '${id}'`,
      `DELETE FROM documents WHERE id = '${id}'`,
    ]) {
      await owner.query('BEGIN');
      try {
        await owner.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
        await owner.query(`SELECT set_config('app.storage_move', 'on', true)`);
        expect(await sqlstateOf(() => owner.query(statement)), statement).toBe('SEA01');
      } finally {
        await owner.query('ROLLBACK');
      }
    }
  });

  it('even the purge role, with the switch on, may change only the bytes, key and size', async () => {
    const orgId = await createOrg(db);
    const id = await inlineDocument(orgId);
    const admin = await adminClient();
    try {
      for (const statement of [
        `UPDATE documents SET expires_on = '2099-01-01' WHERE id = '${id}'`,
        `UPDATE documents SET data = NULL, storage_key = '${orgId}/${randomUUID()}', size_bytes = ${String(bytes.length)}, kind = 'insurance', expires_on = '2099-01-01' WHERE id = '${id}'`,
      ]) {
        await admin.query('BEGIN');
        try {
          await admin.query('SET LOCAL ROLE app_resolver');
          await admin.query(`SELECT set_config('app.storage_move', 'on', true)`);
          expect(await sqlstateOf(() => admin.query(statement)), statement).toBe('42501');
        } finally {
          await admin.query('ROLLBACK');
        }
      }
    } finally {
      await admin.end();
    }
  });

  it('a row holds its bytes or a key: never both, never neither', async () => {
    const orgId = await createOrg(db);
    const person = await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('people')
        .values({ org_id: orgId, first_name: 'A', last_name: 'B' })
        .returning('id')
        .executeTakeFirstOrThrow(),
    );
    const base = {
      org_id: orgId,
      person_id: person.id,
      kind: 'insurance',
      expires_on: '2030-01-01',
      content_type: 'application/pdf',
      sha256: sha,
    };
    const insert = (extra: object) =>
      sqlstateOf(() =>
        withTenant(db, orgId, (tx) =>
          tx
            .insertInto('documents')
            .values({
              ...base,
              token_hash: createHash('sha256').update(randomUUID()).digest('hex'),
              ...extra,
            })
            .execute(),
        ),
      );
    expect(await insert({})).toBe('23514');
    expect(
      await insert({ data: bytes, storage_key: `${orgId}/${randomUUID()}`, size_bytes: 3 }),
    ).toBe('23514');
    expect(await insert({ storage_key: `${orgId}/${randomUUID()}` })).toBe('23514'); // no size
    expect(await insert({ storage_key: `${randomUUID()}/${randomUUID()}`, size_bytes: 3 })).toBe(
      '23514',
    );
    expect(await insert({ storage_key: `${orgId}/${randomUUID()}`, size_bytes: 3 })).toBeNull();
  });
});
