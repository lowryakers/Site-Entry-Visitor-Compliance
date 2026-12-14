// The webhook's outbox across sites (decision 0069): the demo site never sends
// (0049), and the nightly purge takes a visit's deliveries with it (0021). A
// database of its own: there can be one demo site, and the purge works
// across every site at once.
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { dispatchDueWebhooks } from '../../src/webhooks/deliveries.ts';
import type { WebhookSettings } from '../../src/webhooks/sender.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { receiverSettings, startReceiver, type Receiver } from '../support/webhook-receiver.ts';

isolatedDatabase('webhook_demo');

let db: Database;
let receiver: Receiver;
let settings: WebhookSettings;
let admin: pg.Client;
beforeAll(async () => {
  db = runtimeDatabase();
  receiver = await startReceiver();
  settings = receiverSettings(receiver, randomBytes(32));
  admin = await adminClient();
});
afterAll(async () => {
  await receiver.close();
  await admin.end();
  await db.destroy();
});

const log = { warn: () => undefined, error: () => undefined };

it('never queues or sends for the demo site', async () => {
  // The demo has no users, so its address is written as a superuser after it
  // is marked (setup only; the app can never do this).
  const orgId = await createOrg(db);
  await sql`SELECT app.mark_demo_organization(${orgId})`.execute(db);
  const userId = randomUUID();
  const endpointId = randomUUID();
  await admin.query('BEGIN');
  await admin.query("SET LOCAL session_replication_role = 'replica'");
  await admin.query(
    `INSERT INTO users (id, org_id, email, name, role) VALUES ($1, $2, $3, 'Demo', 'owner')`,
    [userId, orgId, `${userId.slice(0, 8)}@example.com`],
  );
  await admin.query(
    `INSERT INTO webhook_endpoints (id, org_id, url, secret_ciphertext, created_by)
     VALUES ($1, $2, $3, 'v1.aXY.dGFn.c2VhbGVk', $4)`,
    [endpointId, orgId, receiver.url(), userId],
  );
  await admin.query('COMMIT');

  // A visit at the demo queues nothing.
  const visitId = (await withTenant(db, orgId, (tx) => FACTORIES.visits(tx, orgId))) as string;
  expect(
    await withTenant(db, orgId, (tx) => tx.selectFrom('webhook_deliveries').selectAll().execute()),
  ).toEqual([]);

  // A row put there by hand is never claimed, and nothing reaches the receiver.
  await withTenant(db, orgId, (tx) =>
    tx
      .insertInto('webhook_deliveries')
      .values({
        org_id: orgId,
        endpoint_id: endpointId,
        visit_id: visitId,
        event: 'visit.signed_in',
      })
      .execute(),
  );
  expect(await dispatchDueWebhooks(db, settings, log)).toBe(0);
  const [row] = await withTenant(db, orgId, (tx) =>
    tx.selectFrom('webhook_deliveries').select(['attempts', 'delivered_at']).execute(),
  );
  expect(row).toEqual({ attempts: 0, delivered_at: null });
  expect(receiver.received).toEqual([]);
});

it('the nightly purge removes a visit’s deliveries with the visit', async () => {
  const orgId = await createOrg(db);
  const userId = (await withTenant(db, orgId, (tx) => FACTORIES.users(tx, orgId))) as string;
  await withTenant(db, orgId, (tx) =>
    tx
      .insertInto('webhook_endpoints')
      .values({
        id: randomUUID(),
        org_id: orgId,
        url: receiver.url(),
        secret_ciphertext: 'v1.aXY.dGFn.c2VhbGVk',
        created_by: userId,
      })
      .execute(),
  );
  const old = (await withTenant(db, orgId, (tx) => FACTORIES.visits(tx, orgId))) as string;
  const recent = (await withTenant(db, orgId, (tx) => FACTORIES.visits(tx, orgId))) as string;
  // Three years ago, and closed (set-up as a superuser, which skips triggers).
  await admin.query('BEGIN');
  await admin.query("SET LOCAL session_replication_role = 'replica'");
  await admin.query(
    `UPDATE visits SET signed_in_at = now() - interval '3 years',
                       signed_out_at = now() - interval '3 years', signed_out_method = 'self'
      WHERE id = $1`,
    [old],
  );
  await admin.query('COMMIT');
  const deliveries = () =>
    withTenant(db, orgId, (tx) =>
      tx.selectFrom('webhook_deliveries').select('visit_id').orderBy('visit_id').execute(),
    );
  expect((await deliveries()).map((d) => d.visit_id).sort()).toEqual([old, recent].sort());

  await sql`SELECT app.purge_expired_records()`.execute(db);
  expect(await deliveries()).toEqual([{ visit_id: recent }]);
});
