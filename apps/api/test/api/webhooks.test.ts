// The signed webhook for sign-ins (decision 0077), end to end against a
// receiver on this machine: saving the address, the secret shown once, each
// sign-in and sign-out delivered and signed, the payload's allowlist (never a
// screening answer), retries with backoff and the cap, and removal.
import { randomBytes } from 'node:crypto';
import {
  EntryConfig,
  SignInResponse,
  WebhookSaved,
  WebhookState,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { buildServer } from '../../src/server.ts';
import { dispatchDueWebhooks, MAX_ATTEMPTS } from '../../src/webhooks/deliveries.ts';
import { PAYLOAD_KEYS } from '../../src/webhooks/payload.ts';
import type { WebhookSettings } from '../../src/webhooks/sender.ts';
import { verifySignature } from '../../src/webhooks/signing.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, createOrg, ownerClient, runtimeDatabase } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import {
  receiverSettings,
  startReceiver,
  type Received,
  type Receiver,
} from '../support/webhook-receiver.ts';
import { isolatedDatabase } from '../support/isolated.ts';

// Webhook deliveries are claimed across every organization: with the shared
// database, this file would claim (and another dispatcher could take) others' rows.
isolatedDatabase('webhooks');
let db: Database;
let app: FastifyInstance;
let receiver: Receiver;
let settings: WebhookSettings;
let admin: pg.Client;
let owner: pg.Client;
const logged: { obj: object; msg: string }[] = [];
const log = {
  warn: (obj: object, msg: string) => logged.push({ obj, msg }),
  error: (obj: object, msg: string) => logged.push({ obj, msg }),
};

beforeAll(async () => {
  db = runtimeDatabase();
  receiver = await startReceiver();
  settings = receiverSettings(receiver, randomBytes(32));
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, webhooks: settings });
  admin = await adminClient();
  owner = await ownerClient();
});
afterAll(async () => {
  await app.close();
  await receiver.close();
  await admin.end();
  await owner.end();
  await db.destroy();
  await closeOutbox();
});

/** Runs the job until nothing more is due (other files' rows may share a batch). */
async function dispatch(): Promise<void> {
  while ((await dispatchDueWebhooks(db, settings, log)) > 0);
}

const call = (cookie: string, method: 'GET' | 'POST' | 'DELETE', payload?: object) =>
  app.inject({
    method,
    url: '/api/staff/webhook',
    headers: { ...fromOurSite, cookie },
    remoteAddress: nextIp(),
    ...(payload ? { payload } : {}),
  });

const stateOf = async (site: SignedUp) =>
  WebhookState.parse((await call(site.cookie, 'GET')).json());

async function save(site: SignedUp, url = receiver.url()) {
  const res = await call(site.cookie, 'POST', { url });
  expect(res.statusCode).toBe(200);
  const saved = WebhookSaved.parse(res.json());
  if (!saved.saved) throw new Error(`refused: ${saved.reason}`);
  return saved;
}

const config = async (site: SignedUp) =>
  EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );

async function signIn(site: SignedUp, request: SignInRequest) {
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  return body;
}

/** The deliveries this receiver got for one visitor, by name in the body. */
const deliveriesFor = (name: string): Received[] =>
  receiver.received.filter((r) => r.body.includes(`"visitor_name":"${name}"`));

describe('Setup, Integrations', () => {
  it('saves a public https address and shows its secret once, never again', async () => {
    const site = await signUpAndSignIn(app);
    expect(await stateOf(site)).toEqual({ endpoint: null, deliveries: [] });
    const saved = await save(site);
    expect(saved.secret).toMatch(/^whsec_/);
    expect(saved.state.endpoint?.url).toBe(receiver.url());
    const later = await call(site.cookie, 'GET');
    expect(later.body).not.toContain(saved.secret);
    // Stored encrypted: not in the table, in any form a query could read.
    const { rows } = await admin.query<{ row: string }>(
      'SELECT row_to_json(e)::text AS row FROM webhook_endpoints e',
    );
    expect(rows.some((r) => r.row.includes(saved.secret.slice(6)))).toBe(false);
  });

  it('refuses http, a login in the URL, and addresses inside, with a reason', async () => {
    const site = await signUpAndSignIn(app);
    for (const [url, reason] of [
      ['http://hooks.example.com/in', 'not_https'],
      ['https://a:b@hooks.example.com/in', 'has_credentials'],
      ['https://localhost/in', 'private_address'],
      ['https://169.254.169.254/latest/meta-data', 'private_address'],
      ['https://[::ffff:127.0.0.1]/in', 'private_address'],
      ['https://nowhere.example.com/in', 'unknown_host'],
      ['hooks', 'not_an_address'],
    ] as const) {
      const res = await call(site.cookie, 'POST', { url });
      expect(WebhookSaved.parse(res.json()), url).toEqual({ saved: false, reason });
    }
    expect((await stateOf(site)).endpoint).toBeNull();
  });

  it('is for owners and admins only', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    expect((await call(staff, 'GET')).statusCode).toBe(403);
    expect((await call(staff, 'POST', { url: receiver.url() })).statusCode).toBe(403);
    expect((await call(staff, 'DELETE')).statusCode).toBe(403);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await call(adminCookie, 'GET')).statusCode).toBe(200);
  });

  it('answers 404 where the server has no key', async () => {
    const off = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
    try {
      const site = await signUpAndSignIn(off);
      const res = await off.inject({
        method: 'GET',
        url: '/api/staff/webhook',
        headers: { cookie: site.cookie },
      });
      expect(res.statusCode).toBe(404);
      const me = await off.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: site.cookie },
      });
      expect(me.json<{ webhooks: boolean }>().webhooks).toBe(false);
      const on = await app.inject({
        method: 'GET',
        url: '/api/me',
        headers: { cookie: (await signUpAndSignIn(app)).cookie },
      });
      expect(on.json<{ webhooks: boolean }>().webhooks).toBe(true);
    } finally {
      await off.close();
    }
  });

  it('records each change in the audit log, with the host only', async () => {
    const site = await signUpAndSignIn(app);
    await save(site, receiver.url('/hooks/catch/123/s3cr3t-token'));
    await save(site);
    await call(site.cookie, 'DELETE');
    const { rows } = await admin.query<{ action: string; data: { host: string } }>(
      `SELECT a.action, a.data FROM audit_log a
        WHERE a.subject_type = 'webhook'
          AND a.org_id = (SELECT org_id FROM webhook_endpoints WHERE url = $1 LIMIT 1)
        ORDER BY a.id`,
      [receiver.url('/hooks/catch/123/s3cr3t-token')],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'webhook.created',
      'webhook.replaced',
      'webhook.created',
      'webhook.removed',
    ]);
    const host = new URL(receiver.url()).host;
    expect(rows.every((r) => r.data.host === host)).toBe(true);
    expect(JSON.stringify(rows)).not.toContain('s3cr3t');
  });
});

describe('deliveries', () => {
  it('sends a signed sign-in and sign-out, with exactly the allowed fields and no screening answers', async () => {
    const site = await signUpAndSignIn(app, 'Webhook Foods');
    const { secret } = await save(site);
    const c = await config(site);
    const contractor = typeByKey(c, 'contractor');
    const request = validSignIn(contractor, 'es', {
      firstName: 'Rosa',
      lastName: `Webhook${Date.now()}`,
      company: 'Diaz Electric',
      email: 'rosa@example.com',
    });
    const signedIn = await signIn(site, { ...request, hostName: 'Dock 4' });
    await dispatch();
    const name = `Rosa ${request.person.lastName}`;
    const [first] = deliveriesFor(name);
    if (!first) throw new Error('no delivery received');

    // The signature, checked as a receiver would, with the secret shown once.
    const header = String(first.headers['entrisa-signature']);
    expect(header).toMatch(/^t=\d+,v1=[0-9a-f]{64}$/);
    expect(verifySignature(secret, first.body, header, new Date())).toBe(true);
    expect(verifySignature(secret, `${first.body} `, header, new Date())).toBe(false);
    expect(first.headers['entrisa-event']).toBe('visit.signed_in');
    expect(first.headers['entrisa-delivery']).toMatch(/^[0-9a-f-]{36}$/);
    expect(first.headers['content-type']).toBe('application/json');

    const payload = JSON.parse(first.body) as Record<string, unknown>;
    expect(Object.keys(payload).sort()).toEqual(
      PAYLOAD_KEYS.filter((k) => k !== 'sign_out_method').sort(),
    );
    expect(payload).toMatchObject({
      event: 'visit.signed_in',
      site: 'Plant 1',
      visitor_name: name,
      company: 'Diaz Electric',
      visitor_type: 'Contractor',
      host: 'Dock 4',
      certificate_status: 'missing',
    });
    expect(payload.time).toBe(signedIn.pass.signedInAt.replace(/\+00:00$/, 'Z'));
    // Never a screening question or answer, a signature, a phone or an email.
    for (const q of contractor.questions) expect(first.body).not.toContain(`"${q.key}"`);
    expect(first.body).not.toMatch(/answer|signature|drawing|svg|phone|email|rosa@/i);

    // The visitor signs out from the pass.
    await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/passes/${signedIn.passToken}/sign-out`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
    });
    await dispatch();
    const out = deliveriesFor(name).find((r) => r.body.includes('visit.signed_out'));
    if (!out) throw new Error('no sign-out delivered');
    const outPayload = JSON.parse(out.body) as Record<string, unknown>;
    expect(Object.keys(outPayload).sort()).toEqual([...PAYLOAD_KEYS].sort());
    expect(outPayload).toMatchObject({
      event: 'visit.signed_out',
      visit_id: payload.visit_id,
      sign_out_method: 'self',
    });
    expect(
      verifySignature(secret, out.body, String(out.headers['entrisa-signature']), new Date()),
    ).toBe(true);

    const state = await stateOf(site);
    expect(state.deliveries.map((d) => [d.event, d.status, d.responseCode])).toEqual([
      ['visit.signed_out', 'delivered', 200],
      ['visit.signed_in', 'delivered', 200],
    ]);
  });

  it('sends nothing for a visitor stopped by screening: there is no visit', async () => {
    const site = await signUpAndSignIn(app);
    await save(site);
    const guest = typeByKey(await config(site), 'guest');
    const request = validSignIn(guest, 'en', { firstName: 'Ill', lastName: `Guest${Date.now()}` });
    const res = await app.inject({
      method: 'POST',
      url: `/api/entry/${site.entryToken}/visits`,
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { ...request, answers: { ...request.answers, illness: 'yes' } },
    });
    expect(SignInResponse.parse(res.json()).outcome).toBe('blocked');
    await dispatch();
    expect(deliveriesFor(`Ill ${request.person.lastName}`)).toEqual([]);
    expect((await stateOf(site)).deliveries).toEqual([]);
  });

  it('covers the automatic sign-out, saying it was automatic', async () => {
    const orgId = await createOrg(db);
    const userId = await withTenant(db, orgId, (tx) => FACTORIES.users(tx, orgId));
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('webhook_endpoints')
        .values({
          id: crypto.randomUUID(),
          org_id: orgId,
          url: receiver.url(),
          secret_ciphertext: 'v1.aXY.dGFn.c2VhbGVk',
          created_by: userId as string,
        })
        .execute(),
    );
    const visitId = await withTenant(db, orgId, (tx) => FACTORIES.visits(tx, orgId));
    await owner.query('BEGIN');
    await owner.query('ALTER TABLE visits DISABLE TRIGGER visits_guard');
    await owner.query(`SELECT set_config('app.org_id', $1, true)`, [orgId]);
    await owner.query(
      `UPDATE visits SET signed_in_at = now() - interval '13 hours' WHERE id = $1`,
      [visitId],
    );
    await owner.query('ALTER TABLE visits ENABLE TRIGGER visits_guard');
    await owner.query('COMMIT');
    await sql`SELECT app.close_stale_visits()`.execute(db);
    const queued = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('webhook_deliveries')
        .select(['event', 'visit_id'])
        .orderBy('created_at')
        .execute(),
    );
    expect(queued).toEqual([
      { event: 'visit.signed_in', visit_id: visitId },
      { event: 'visit.signed_out', visit_id: visitId },
    ]);
  });

  it('retries a failure with growing gaps, keeps only the status, and gives up after the last try', async () => {
    const site = await signUpAndSignIn(app);
    await save(site);
    receiver.answer(500);
    try {
      const request = validSignIn(typeByKey(await config(site), 'driver'), 'en', {
        firstName: 'Retry',
        lastName: `Driver${Date.now()}`,
      });
      await signIn(site, request);
      await dispatch();
      const [d] = (await stateOf(site)).deliveries;
      expect(d).toMatchObject({
        status: 'retrying',
        attempts: 1,
        responseCode: 500,
        problem: 'status',
      });
      const gap = async () => {
        const { rows } = await admin.query<{ minutes: number }>(
          `SELECT round(extract(epoch FROM next_attempt_at - last_attempt_at) / 60)::int AS minutes
             FROM webhook_deliveries WHERE id = $1`,
          [d?.id],
        );
        return rows[0]?.minutes;
      };
      expect(await gap()).toBe(1);
      const due = () =>
        admin.query(`UPDATE webhook_deliveries SET next_attempt_at = now() WHERE id = $1`, [d?.id]);
      await due();
      await dispatch();
      expect(await gap()).toBe(2);
      await due();
      await dispatch();
      expect(await gap()).toBe(4);
      expect((await stateOf(site)).deliveries[0]).toMatchObject({
        status: 'retrying',
        attempts: 3,
      });
      // Jump to the last try: it fails too, and the delivery is given up on.
      await admin.query(
        `UPDATE webhook_deliveries SET attempts = $2, next_attempt_at = now() WHERE id = $1`,
        [d?.id, MAX_ATTEMPTS - 1],
      );
      await dispatch();
      expect((await stateOf(site)).deliveries[0]).toMatchObject({
        status: 'failed',
        attempts: MAX_ATTEMPTS,
        responseCode: 500,
      });
      const tries = deliveriesFor(`Retry ${request.person.lastName}`).length;
      receiver.answer(200);
      await admin.query(`UPDATE webhook_deliveries SET next_attempt_at = now() WHERE id = $1`, [
        d?.id,
      ]);
      await dispatch();
      expect(deliveriesFor(`Retry ${request.person.lastName}`).length).toBe(tries);
      // Its failures were logged with the host, never the path, payload or secret.
      const lines = JSON.stringify(logged);
      expect(lines).toContain('webhook delivery failed');
      expect(lines).not.toMatch(/hooks\/entrisa|whsec_|Retry Driver/);
    } finally {
      receiver.answer(200);
    }
  });

  it('gives up on a last try that never finished (the sender died)', async () => {
    const site = await signUpAndSignIn(app);
    await save(site);
    receiver.answer(500);
    try {
      await signIn(site, validSignIn(typeByKey(await config(site), 'driver'), 'en'));
      await dispatch();
    } finally {
      receiver.answer(200);
    }
    const [d] = (await stateOf(site)).deliveries;
    await admin.query(
      `UPDATE webhook_deliveries SET attempts = $2, next_attempt_at = now() - interval '1 minute' WHERE id = $1`,
      [d?.id, MAX_ATTEMPTS],
    );
    await dispatch();
    expect((await stateOf(site)).deliveries[0]).toMatchObject({ status: 'failed' });
  });

  it('does not send what was waiting once the address is removed or replaced', async () => {
    const site = await signUpAndSignIn(app);
    await save(site);
    const request = validSignIn(typeByKey(await config(site), 'driver'), 'en', {
      firstName: 'Removed',
      lastName: `Driver${Date.now()}`,
    });
    await signIn(site, request);
    const removed = WebhookState.parse((await call(site.cookie, 'DELETE')).json());
    expect(removed.endpoint).toBeNull();
    await dispatch();
    expect(deliveriesFor(`Removed ${request.person.lastName}`)).toEqual([]);
    expect((await stateOf(site)).deliveries.map((d) => d.status)).toEqual(['not_sent']);
    // With no address, a sign-in queues nothing.
    await signIn(site, validSignIn(typeByKey(await config(site), 'driver'), 'en'));
    expect((await stateOf(site)).deliveries).toHaveLength(1);
  });

  it('shows the last 20 only', async () => {
    const site = await signUpAndSignIn(app);
    await save(site);
    const driver = typeByKey(await config(site), 'driver');
    for (let i = 0; i < 11; i += 1) await signIn(site, validSignIn(driver, 'en'));
    expect((await stateOf(site)).deliveries).toHaveLength(20);
  });
});
