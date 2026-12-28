// An unhandled database error is logged by its code and constraint, never by
// the values in it (decision 0123). Postgres puts the row's value in a unique
// violation's detail (`Key (email)=(…) already exists.`), and some messages
// quote the value too. The server's own logger serializers and error handler,
// with a real error raised by Postgres.
import { Writable } from 'node:stream';
import Fastify, { type FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { registerErrorHandling } from '../../src/http/errors.ts';
import { SecretPaths } from '../../src/http/log-redaction.ts';
import { loggerSerializers } from '../../src/server.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';

const FAKE_EMAIL = 'fake.person.not.real@example.test';
const logged: string[] = [];
let db: Database;
let app: FastifyInstance;

beforeAll(async () => {
  db = runtimeDatabase();
  const stream = new Writable({
    write(chunk: Buffer, _encoding, done) {
      logged.push(chunk.toString());
      done();
    },
  });
  app = Fastify({
    logger: { level: 'info', stream, serializers: loggerSerializers(new SecretPaths()) },
  });
  registerErrorHandling(app);
  // A unique violation as Postgres raises it: SQLSTATE 23505, the constraint,
  // and the duplicate address in the detail. growth.leads has no row-level
  // security, so Postgres writes the key's value into the detail (a tenant
  // table's RLS makes Postgres leave it out).
  const orgId = await createOrg(db, 'Fake Error Log Co');
  app.get('/unique', async () => {
    await db.transaction().execute(async (tx) => {
      for (const name of ['Fake One', 'Fake Two'])
        await tx
          .insertInto('growth.leads')
          .values({
            org_id: orgId,
            name,
            email: FAKE_EMAIL,
            language: 'en',
            timezone: 'America/Chicago',
            company: 'Fake Error Log Co',
          })
          .execute();
      // Never kept: the second insert fails first.
    });
    return {};
  });
  // A message that quotes the value itself (invalid input syntax).
  app.get('/cast', async () => {
    await sql`SELECT ${FAKE_EMAIL}::uuid`.execute(db);
    return {};
  });
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

it('a unique violation is logged with its code and constraint, without the email', async () => {
  const from = logged.length;
  const res = await app.inject({ method: 'GET', url: '/unique' });
  expect(res.statusCode).toBe(500);
  expect(res.body).not.toContain(FAKE_EMAIL);
  const lines = logged.slice(from).join('');
  const entry = logged
    .slice(from)
    .map((l) => JSON.parse(l) as { msg: string; err?: Record<string, unknown> })
    .find((l) => l.msg === 'unhandled error');
  expect(entry?.err).toMatchObject({ code: '23505', constraint: 'leads_email_key' });
  expect(lines).not.toContain(FAKE_EMAIL);
  expect(lines).not.toContain('fake.person');
});

it('an error whose message quotes the value is logged without it', async () => {
  const from = logged.length;
  await app.inject({ method: 'GET', url: '/cast' });
  const lines = logged.slice(from).join('');
  expect(lines).toContain('22P02');
  expect(lines).not.toContain(FAKE_EMAIL);
});
