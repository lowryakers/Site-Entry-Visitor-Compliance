// The cross-tenant functions added for accounts, email and auto sign-out.
// Each bypasses row-level security, so each is pinned down here exactly.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createOrg, ownerClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';
import { isolatedDatabase } from '../support/isolated.ts';

const hash = (t: string) => createHash('sha256').update(t).digest('hex');
const token = () => randomBytes(24).toString('base64url');
const minutes = (n: number) => new Date(Date.now() + n * 60_000);

// The outbox claim works across every organization: with the shared database
// it would claim other files' email, and could miss this file's among them.
isolatedDatabase('account_functions');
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

async function user(orgId: string, email: string, deactivated = false): Promise<string> {
  return withTenant(
    db,
    orgId,
    async (tx) =>
      (
        await tx
          .insertInto('users')
          .values({
            org_id: orgId,
            email,
            name: 'Sam',
            role: 'admin',
            deactivated_at: deactivated ? new Date() : null,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id,
  );
}

describe('find_login_accounts', () => {
  it('finds every active account with the email, at every org, ignoring case', async () => {
    const email = `${randomUUID().slice(0, 8)}@example.com`;
    const [a, b, c] = [await createOrg(db), await createOrg(db), await createOrg(db)];
    await user(a, email);
    await user(b, email);
    await user(c, email, true);
    const r = await sql<{
      org_id: string;
    }>`SELECT org_id FROM app.find_login_accounts(${'  ' + email.toUpperCase()})`.execute(db);
    expect(r.rows.map((x) => x.org_id).sort()).toEqual([a, b].sort());
  });
});

describe('resolve_login_token and resolve_session', () => {
  it('accept only live, unused, unexpired credentials of active users', async () => {
    const orgId = await createOrg(db);
    const active = await user(orgId, `${randomUUID().slice(0, 8)}@example.com`);
    const gone = await user(orgId, `${randomUUID().slice(0, 8)}@example.com`, true);
    const t = { good: token(), used: token(), expired: token(), deactivated: token() };
    await withTenant(db, orgId, async (tx) => {
      await tx
        .insertInto('login_tokens')
        .values([
          { org_id: orgId, user_id: active, token_hash: hash(t.good), expires_at: minutes(15) },
          {
            org_id: orgId,
            user_id: active,
            token_hash: hash(t.used),
            expires_at: minutes(15),
            used_at: new Date(),
          },
          {
            org_id: orgId,
            user_id: gone,
            token_hash: hash(t.deactivated),
            expires_at: minutes(15),
          },
        ])
        .execute();
      await tx
        .insertInto('sessions')
        .values([
          { org_id: orgId, user_id: active, token_hash: hash(t.good), expires_at: minutes(60) },
          {
            org_id: orgId,
            user_id: active,
            token_hash: hash(t.used),
            expires_at: minutes(60),
            revoked_at: new Date(),
          },
          {
            org_id: orgId,
            user_id: gone,
            token_hash: hash(t.deactivated),
            expires_at: minutes(60),
          },
        ])
        .execute();
    });
    // An expired credential cannot even be stored with expires_at in the past
    // relative to created_at, so expiry is checked by backdating created_at.
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('login_tokens')
        .values({
          org_id: orgId,
          user_id: active,
          token_hash: hash(t.expired),
          created_at: minutes(-30),
          expires_at: minutes(-15),
        })
        .execute(),
    );
    const login = async (x: string) =>
      (await sql`SELECT * FROM app.resolve_login_token(${hash(x)})`.execute(db)).rows.length;
    const session = async (x: string) =>
      (await sql`SELECT * FROM app.resolve_session(${hash(x)})`.execute(db)).rows.length;
    expect([
      await login(t.good),
      await login(t.used),
      await login(t.expired),
      await login(t.deactivated),
    ]).toEqual([1, 0, 0, 0]);
    expect([
      await session(t.good),
      await session(t.used),
      await session(t.deactivated),
      await session(token()),
    ]).toEqual([1, 0, 0, 0]);
  });
});

describe('outbound email claiming', () => {
  it('claims each due email once, counts attempts, clears data when sent, gives up after five failures', async () => {
    const orgId = await createOrg(db);
    const id = await withTenant(
      db,
      orgId,
      async (tx) =>
        (
          await tx
            .insertInto('outbound_emails')
            .values({
              org_id: orgId,
              to_address: 'a@example.com',
              template: 'login_link',
              language: 'en',
              data: JSON.stringify({ link: 'secret' }),
            })
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id,
    );
    const claim = async () =>
      (
        await sql<{
          id: string;
          attempts: number;
        }>`SELECT id, attempts FROM app.claim_outbound_emails(1000)`.execute(db)
      ).rows.filter((r) => r.id === id);
    const first = await claim();
    expect(first).toEqual([{ id, attempts: 1 }]);
    expect(await claim()).toEqual([]); // not due again until its backoff passes

    await sql`SELECT app.finish_outbound_email(${id}, ${'SMTP said no'})`.execute(db);
    const failedOnce = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('outbound_emails')
        .select(['sent_at', 'failed_at', 'last_error', 'data'])
        .executeTakeFirstOrThrow(),
    );
    expect(failedOnce).toMatchObject({
      sent_at: null,
      failed_at: null,
      last_error: 'SMTP said no',
      data: { link: 'secret' },
    });

    await sql`SELECT app.finish_outbound_email(${id}, ${null})`.execute(db);
    const sent = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('outbound_emails').select(['sent_at', 'data']).executeTakeFirstOrThrow(),
    );
    expect(sent.sent_at).not.toBeNull();
    expect(sent.data).toEqual({});
  });

  it('gives up on an email after its fifth failed attempt', async () => {
    const orgId = await createOrg(db);
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('outbound_emails')
        .values({
          org_id: orgId,
          to_address: 'b@example.com',
          template: 'login_link',
          language: 'en',
          attempts: 5,
        })
        .execute(),
    );
    const id = (
      await withTenant(db, orgId, (tx) =>
        tx.selectFrom('outbound_emails').select('id').executeTakeFirstOrThrow(),
      )
    ).id;
    await sql`SELECT app.finish_outbound_email(${id}, ${'bounced'})`.execute(db);
    const row = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('outbound_emails').select('failed_at').executeTakeFirstOrThrow(),
    );
    expect(row.failed_at).not.toBeNull();
  });
});

describe('close_stale_visits', () => {
  it('closes only visits open longer than their location allows, as auto, with an audit entry', async () => {
    const orgId = await createOrg(db);
    await withTenant(db, orgId, (tx) => FACTORIES.visits(tx, orgId));
    await withTenant(db, orgId, (tx) => FACTORIES.visits(tx, orgId));
    const [old, fresh] = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('visits').select('id').execute(),
    );
    if (!old || !fresh) throw new Error('expected two visits');
    // Backdate one visit's sign-in as the owner: the guard forbids it for everyone,
    // so the trigger is disabled for this setup step only, inside a rolled-forward transaction.
    await owner.query('BEGIN');
    await owner.query('ALTER TABLE visits DISABLE TRIGGER visits_guard');
    await owner.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
    await owner.query(
      `UPDATE visits SET signed_in_at = now() - interval '13 hours' WHERE id = $1`,
      [old.id],
    );
    await owner.query('ALTER TABLE visits ENABLE TRIGGER visits_guard');
    await owner.query('COMMIT');

    await sql`SELECT app.close_stale_visits()`.execute(db);
    const rows = await withTenant(db, orgId, async (tx) => ({
      visits: await tx.selectFrom('visits').select(['id', 'signed_out_method']).execute(),
      audit: await tx
        .selectFrom('audit_log')
        .select(['subject_id', 'data'])
        .where('action', '=', 'visit.signed_out')
        .execute(),
    }));
    expect(rows.visits.find((v) => v.id === old.id)?.signed_out_method).toBe('auto');
    expect(rows.visits.find((v) => v.id === fresh.id)?.signed_out_method).toBeNull();
    expect(rows.audit).toEqual([{ subject_id: old.id, data: { method: 'auto' } }]);
  });
});

it('an entry point’s stored token must match its hash', async () => {
  const orgId = await createOrg(db);
  const code = await sqlstateOf(() =>
    withTenant(db, orgId, async (tx) => {
      const loc = await tx
        .insertInto('locations')
        .values({ org_id: orgId, name: 'P', timezone: 'UTC' })
        .returning('id')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('entry_points')
        .values({
          org_id: orgId,
          location_id: loc.id,
          kind: 'qr',
          label: 'Gate',
          token: 'abc',
          token_hash: hash('xyz'),
        })
        .execute();
    }),
  );
  expect(code).toBe('23514');
});
