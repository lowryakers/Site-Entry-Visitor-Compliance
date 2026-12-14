// The setup help job (decision 0074), app.end_setup_help(): a helper past its
// end leaves the team; a form 30 days after upload goes, row and bucket object;
// the helper's audit entries expire with the site's period.
import { SetupForms, Team } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { HELPER_EMAIL } from '../../src/domain/team.ts';
import { buildServer } from '../../src/server.ts';
import { processDeletions } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';
import { fileRequest, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

// The job works across every organization.
isolatedDatabase('setup_help_job');

let db: Database;
let admin: pg.Client;
let mock: S3Mock;
let storage: Storage;
let app: FastifyInstance;
const log = { info: () => undefined, warn: () => undefined, error: () => undefined };

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  mock = await startS3Mock();
  storage = s3Storage(settingsFor(mock), log);
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, storage });
});
afterAll(async () => {
  await app.close();
  await mock.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const runJob = async () =>
  (
    await admin.query<{ helpers_ended: number; forms_deleted: number }>(
      'SELECT * FROM app.end_setup_help()',
    )
  ).rows[0];

const orgOf = async (site: SignedUp) =>
  (await admin.query<{ org_id: string }>('SELECT org_id FROM users WHERE email = $1', [site.email]))
    .rows[0]?.org_id ?? '';

/** A form sent the way the browser sends it with the bucket on. */
async function sendForm(site: SignedUp): Promise<{ id: string; key: string; uploadId: string }> {
  const body = pdfOf(4000);
  const { ticket } = await ticketFrom(
    app,
    '/api/staff/setup-help/forms/uploads',
    { filename: 'form.pdf', ...fileRequest(body) },
    { cookie: site.cookie },
  );
  if (!ticket) throw new Error('no ticket');
  await putTo(ticket, body);
  const res = await app.inject({
    method: 'POST',
    url: '/api/staff/setup-help/forms?filename=form.pdf',
    headers: { ...fromOurSite, cookie: site.cookie },
    remoteAddress: nextIp(),
    payload: { uploadId: ticket.uploadId },
  });
  const id = SetupForms.parse(res.json())[0]?.id ?? '';
  const row = await admin.query<{ storage_key: string }>(
    'SELECT storage_key FROM setup_forms WHERE id = $1',
    [id],
  );
  return { id, key: row.rows[0]?.storage_key ?? '', uploadId: ticket.uploadId };
}

const age = (id: string, uploadId: string, days: number) =>
  Promise.all([
    admin.query(
      `UPDATE setup_forms SET uploaded_at = now() - make_interval(days => $2) WHERE id = $1`,
      [id, days],
    ),
    admin.query(
      `UPDATE pending_uploads SET created_at = now() - make_interval(days => $2) WHERE id = $1`,
      [uploadId, days],
    ),
  ]);

describe('a form sent for setup help', () => {
  it('is deleted 30 days after upload, row and bucket object, and not a day before', async () => {
    const site = await signUpAndSignIn(app);
    const old = await sendForm(site);
    const young = await sendForm(site);
    await age(old.id, old.uploadId, 30);
    await age(young.id, young.uploadId, 29);

    expect(await runJob()).toEqual({ helpers_ended: 0, forms_deleted: 1 });
    const left = await admin.query<{ id: string }>('SELECT id FROM setup_forms');
    expect(left.rows.map((r) => r.id)).toEqual([young.id]);
    const uploads = await admin.query('SELECT 1 FROM pending_uploads WHERE id = $1', [
      old.uploadId,
    ]);
    expect(uploads.rowCount).toBe(0);

    // The deletion job removes the object the row held; the young one's stays.
    expect(mock.objects.has(old.key)).toBe(true);
    await processDeletions(db, storage, log);
    expect(mock.objects.has(old.key)).toBe(false);
    expect(mock.objects.has(young.key)).toBe(true);

    // Running it again changes nothing.
    expect(await runJob()).toEqual({ helpers_ended: 0, forms_deleted: 0 });
  });
});

describe('the helper', () => {
  it('leaves the team at its end: sessions ended, a system entry, and can be asked again', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const call = (method: 'GET' | 'POST', url: string, cookie = site.cookie) =>
      app.inject({ method, url, headers: { ...fromOurSite, cookie }, remoteAddress: nextIp() });
    expect((await call('POST', '/api/staff/team/helper')).statusCode).toBe(200);
    const mail = await admin.query<{ data: { link: string } }>(
      `SELECT data FROM outbound_emails WHERE org_id = $1 AND to_address = $2`,
      [orgId, HELPER_EMAIL],
    );
    const consumed = await app.inject({
      method: 'POST',
      url: '/api/auth/consume',
      headers: fromOurSite,
      remoteAddress: nextIp(),
      payload: { token: new URL(mail.rows[0]?.data.link ?? '').pathname.split('/').at(-1) },
    });
    const helperCookie = [consumed.headers['set-cookie']].flat()[0]?.split(';')[0] ?? '';
    expect((await call('GET', '/api/staff/content', helperCookie)).statusCode).toBe(200);

    // Not yet over: the job leaves it.
    expect(await runJob()).toEqual({ helpers_ended: 0, forms_deleted: 0 });
    await admin.query(
      `UPDATE users SET helper_until = now() - interval '1 second' WHERE org_id = $1 AND email = $2`,
      [orgId, HELPER_EMAIL],
    );
    expect(await runJob()).toEqual({ helpers_ended: 1, forms_deleted: 0 });

    const helper = await admin.query<{ id: string; deactivated_at: Date | null }>(
      'SELECT id, deactivated_at FROM users WHERE org_id = $1 AND email = $2',
      [orgId, HELPER_EMAIL],
    );
    expect(helper.rows[0]?.deactivated_at).not.toBeNull();
    const open = await admin.query(
      'SELECT 1 FROM sessions WHERE user_id = $1 AND revoked_at IS NULL',
      [helper.rows[0]?.id],
    );
    expect(open.rowCount).toBe(0);
    const ended = await admin.query<{ actor_type: string }>(
      `SELECT actor_type FROM audit_log WHERE org_id = $1 AND action = 'user.helper_ended'`,
      [orgId],
    );
    expect(ended.rows).toEqual([{ actor_type: 'system' }]);
    expect((await call('GET', '/api/staff/content', helperCookie)).statusCode).toBe(401);
    const team = Team.parse((await call('GET', '/api/staff/team')).json());
    expect(team.some((m) => m.email === HELPER_EMAIL)).toBe(false);

    // Asked again, the same helper comes back for a new 7 days.
    const again = Team.parse((await call('POST', '/api/staff/team/helper')).json());
    expect(again.find((m) => m.email === HELPER_EMAIL)?.id).toBe(helper.rows[0]?.id);
  });

  it('has its audit entries expire with the site’s period, like the site’s people’s', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    await admin.query(
      `INSERT INTO audit_log (org_id, occurred_at, actor_type, action)
       VALUES ($1, now() - interval '10 years', 'support', 'host.added'),
              ($1, now() - interval '1 day', 'support', 'host.added')`,
      [orgId],
    );
    await runJob();
    const left = await admin.query(
      `SELECT 1 FROM audit_log WHERE org_id = $1 AND actor_type = 'support'`,
      [orgId],
    );
    expect(left.rowCount).toBe(1);
  });
});
