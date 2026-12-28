// Decision 0090, "The person is already inside": a kept sign-in is refused
// only for a reason the decision lists, because a refused one stays on the
// device, marked, and is never sent again. The list is KEPT_REFUSALS; the
// batch route answers any other error as the server's, so the device keeps
// the sign-in and sends it later. Both halves are checked here: the list is
// the decision's, word for word, and a refusal added later anywhere on the
// way (stood in for by a check that suddenly refuses) drops nothing.
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  isScreeningQuestion,
  OfflineBatchResponse,
  type OfflineSignInRequest,
  type Pack,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { badRequest } from '../../src/http/http-error.ts';
import { KEPT_REFUSALS } from '../../src/domain/offline-sign-in.ts';
import { createCustomer } from '../../src/domain/setup.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { answersFor, validSignIn } from '../support/sign-in.ts';
import type * as SafetyVideoModule from '../../src/domain/safety-video.ts';

type SafetyVideo = typeof SafetyVideoModule;

// A check every passed kept sign-in goes through, made to refuse on demand.
const newRule = vi.hoisted(() => ({ refuses: false }));
vi.mock('../../src/domain/safety-video.ts', async (original) => {
  const real = await original<SafetyVideo>();
  return {
    ...real,
    watchForSignIn: (...args: Parameters<typeof real.watchForSignIn>) => {
      if (newRule.refuses) throw badRequest('A rule added after this decision');
      return real.watchForSignIn(...args);
    },
  };
});

const decision = readFileSync(
  new URL('../../../../docs/decisions/0090-kiosk-sign-in-with-no-signal.md', import.meta.url),
  'utf8',
);

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

it('a kept sign-in is refused only for the reasons decision 0090 lists', () => {
  // Adding a reason means adding it here, to the decision, and to the code.
  expect(Object.keys(KEPT_REFUSALS).sort()).toEqual([
    'document_twice',
    'expired',
    'foreign_agreement',
    'pass_mismatch',
    'pass_taken',
    'screening_answer',
    'sent_before_made',
    'signed_twice',
    'stopped_with_evidence',
    'unknown_type',
    'upload_not_ours',
    'wording_mismatch',
  ]);
  const section = decision.split('**Refused only for these reasons')[1]?.split('\n\n**')[0] ?? '';
  const listed = [...section.matchAll(/^- `([a-z_]+)`/gm)].map((m) => m[1]);
  expect(listed.sort()).toEqual(Object.keys(KEPT_REFUSALS).sort());
});

it('any other refusal on the way is the server’s: nothing is refused, and the sign-in is stored when sent again', async () => {
  const customer = await createCustomer(db, {
    organizationName: 'Acme Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack: loadPacks().get('food_plant') as Pack,
  });
  const token = `kiosk_rule_${randomUUID().replace(/-/g, '').slice(0, 16)}`;
  await withTenant(db, customer.orgId, (tx) =>
    tx
      .insertInto('entry_points')
      .values({
        org_id: customer.orgId,
        location_id: customer.locationId,
        kind: 'kiosk',
        label: 'Gate tablet',
        token,
        token_hash: hashToken(token),
      })
      .execute(),
  );
  const config = EntryConfig.parse(
    (
      await app.inject({ method: 'GET', url: `/api/entry/${token}`, remoteAddress: nextIp() })
    ).json(),
  );
  const type = config.visitorTypes[0];
  if (!type) throw new Error('food_plant has no visitor type');
  const online = validSignIn(type, 'en', { firstName: 'Ana', lastName: 'Gate' });
  const screening = new Set(type.questions.filter(isScreeningQuestion).map((q) => q.key));
  const one: OfflineSignInRequest = {
    visitorTypeId: type.id,
    language: 'en',
    person: online.person,
    answers: Object.fromEntries(
      Object.entries(answersFor(type)).filter(([key]) => !screening.has(key)),
    ),
    signatures: online.signatures,
    clientId: randomUUID(),
    recordedAt: new Date(Date.now() - 60_000).toISOString(),
    sentAt: new Date().toISOString(),
    screening: 'passed',
  };
  const send = () =>
    app.inject({
      method: 'POST',
      headers: fromOurSite,
      url: `/api/entry/${token}/offline-visits`,
      payload: { signIns: [one] },
      remoteAddress: nextIp(),
    });

  newRule.refuses = true;
  const refusedBefore = await send();
  newRule.refuses = false;
  // Never a per-sign-in refusal the device would keep as unsent for good.
  expect(refusedBefore.statusCode).toBe(500);
  const visits = () =>
    withTenant(db, customer.orgId, (tx) => tx.selectFrom('visits').select('client_id').execute());
  expect(await visits()).toEqual([]);

  const again = await send();
  expect(again.statusCode).toBe(200);
  expect(OfflineBatchResponse.parse(again.json()).results).toEqual([
    expect.objectContaining({ outcome: 'signed_in' }),
  ]);
  expect(await visits()).toEqual([{ client_id: one.clientId }]);
});
