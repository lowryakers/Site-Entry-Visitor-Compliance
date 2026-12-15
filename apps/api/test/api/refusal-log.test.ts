// A refused request's cause is in the API's debug log (so a 400 in CI says
// why), as the paths of the refused fields and the kind of each refusal,
// never what the caller sent.
import { afterAll, beforeAll, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';

let db: Database;
let app: FastifyInstance;
const lines: string[] = [];

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({
    db,
    logLevel: 'debug',
    logStream: { write: (line: string) => lines.push(line) } as unknown as NodeJS.WritableStream,
    schedulingEnabled: true,
  });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

it('a body the schema refuses: its paths and kinds are logged, not its values', async () => {
  const secret = 'not-an-email-but-a-value-that-must-not-be-logged';
  const res = await app.inject({
    method: 'POST',
    url: '/api/book/any-page/bookings',
    headers: fromOurSite,
    payload: { kind: 'delivery', email: secret, name: 'Sam', company: 'Acme', language: 'en' },
  });
  expect(res.statusCode).toBe(400);
  const refused = lines
    .map((l) => JSON.parse(l) as { msg?: string; refused?: { in: string; issues: unknown[] } })
    .find((l) => l.msg === 'request refused: invalid fields');
  expect(refused?.refused?.in).toBe('body');
  expect(refused?.refused?.issues).toEqual(
    expect.arrayContaining([
      { path: '/email', code: 'custom' },
      { path: '/startsAt', code: 'invalid_type' },
    ]),
  );
  expect(lines.join('\n')).not.toContain(secret);
});
