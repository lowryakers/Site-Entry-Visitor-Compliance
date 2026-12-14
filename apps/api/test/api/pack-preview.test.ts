// Sign-up's "See what visitors will see" (decision 0072): every pack sign-up
// offers, in both setups and both languages, shown as the visitor screens of
// a site set up from it would show it, with nothing written and no demo
// needed. A pack added later is covered here without a test of its own.
import {
  EntryConfig,
  ErrorResponse,
  PackChoices,
  PreviewSignInResponse,
  SETUPS,
  type EntryVisitorType,
  type Question,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer } from '../../src/domain/setup.ts';
import { loadEntryConfig } from '../../src/domain/visits.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
let offered: string[];
const packs = loadPacks();

beforeAll(async () => {
  db = runtimeDatabase();
  // The demo is off: the preview never needs it.
  app = await buildServer({ db, logLevel: 'silent', demoEnabled: false });
  offered = PackChoices.parse((await app.inject({ method: 'GET', url: '/api/packs' })).json()).map(
    (p) => p.id,
  );
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

const preview = (packId: string, setup: string) =>
  app.inject({ method: 'GET', url: `/api/packs/${packId}/preview?setup=${setup}` });
const submit = (packId: string, setup: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: `/api/packs/${packId}/preview/visits?setup=${setup}`,
    headers: fromOurSite,
    payload,
  });

/** What a visitor sees of a type, without the ids a site's rows give it. */
const seen = (t: EntryVisitorType) => ({
  key: t.key,
  name: t.name,
  questions: t.questions,
  documents: t.documents,
  agreements: t.agreements.map(({ revisionId: _id, reusable: _r, ...a }) => a),
});

const screening = (q: Question): q is Extract<Question, { type: 'yes_no' }> =>
  q.type === 'yes_no' && q.allowedAnswer !== undefined;

it('sign-up offers at least one pack to preview', () => {
  expect(offered.length).toBeGreaterThan(0);
});

describe.each(SETUPS.map((s) => [s] as const))('the %s setup', (setup) => {
  it('of each offered pack shows what a site set up from it shows, word for word', async () => {
    for (const id of offered) {
      const pack = packs.get(id);
      if (!pack) throw new Error(id);
      const res = await preview(id, setup);
      expect(res.statusCode, res.body).toBe(200);
      const shown = EntryConfig.parse(res.json());
      const { orgId, locationId } = await createCustomer(db, {
        organizationName: 'Preview Check Co',
        locationName: 'Plant',
        timezone: 'America/Denver',
        pack,
        setup,
      });
      const real = await withTenant(db, orgId, async (tx) => {
        const point = await tx.selectFrom('entry_points').select('id').executeTakeFirstOrThrow();
        return loadEntryConfig(
          tx,
          { orgId, locationId, entryPointId: point.id, demo: false },
          '/api/entry/x/logo',
        );
      });
      // Same types, questions, documents and agreements, with the same content
      // hashes a site's own revisions have.
      expect(shown.visitorTypes.map(seen), id).toEqual(real.visitorTypes.map(seen));
      expect(shown.site).toMatchObject({ demo: false, kiosk: false, hosts: [], logoUrl: null });
    }
  });

  it('walks to the pass, or the pack’s stop message, in both languages', async () => {
    for (const id of offered) {
      const config = EntryConfig.parse((await preview(id, setup)).json());
      for (const type of config.visitorTypes) {
        for (const language of ['en', 'es'] as const) {
          const request = validSignIn(type, language, {
            firstName: 'Ana',
            lastName: 'Ruiz',
            email: 'ana@example.com',
            company: 'Ruiz Hauling',
          });
          // Each screening question the visitor is asked, answered the other way.
          for (const q of type.questions.filter((e) => screening(e) && e.key in request.answers)) {
            if (!screening(q)) continue;
            const res = await submit(id, setup, {
              ...request,
              answers: { ...request.answers, [q.key]: q.allowedAnswer === 'no' ? 'yes' : 'no' },
            });
            expect(res.statusCode, res.body).toBe(200);
            expect(PreviewSignInResponse.parse(res.json())).toEqual({
              outcome: 'blocked',
              message: q.blockedMessage,
            });
          }
          const res = await submit(id, setup, request);
          expect(res.statusCode, res.body).toBe(200);
          expect(PreviewSignInResponse.parse(res.json())).toMatchObject({
            outcome: 'preview',
            pass: { visitorName: 'Ana Ruiz', visitorTypeName: type.name, signedOutAt: null },
          });
        }
      }
    }
  });
});

describe('the preview refuses', () => {
  it('a pack sign-up does not offer, and one that does not exist', async () => {
    const hidden = [...packs.keys()].filter((id) => !offered.includes(id));
    for (const id of [...hidden, 'no_such_pack']) {
      const res = await preview(id, 'full');
      expect(res.statusCode).toBe(404);
      expect(ErrorResponse.parse(res.json()).error.code).toBe('not_found');
    }
  });

  it('a walk with an agreement unsigned, or signed in other words', async () => {
    const id = offered[0] ?? '';
    const config = EntryConfig.parse((await preview(id, 'full')).json());
    const type = config.visitorTypes.find((t) => t.agreements.some((a) => a.requireSignature));
    if (!type) throw new Error('no type signs an agreement');
    const request = validSignIn(type, 'en');
    expect((await submit(id, 'full', { ...request, signatures: [] })).statusCode).toBe(400);
    const wrong = request.signatures.map((s) => ({ ...s, contentHash: 'a'.repeat(64) }));
    expect((await submit(id, 'full', { ...request, signatures: wrong })).statusCode).toBe(400);
  });

  it('files, a returning phone and a booking: the request has no place for them', async () => {
    const id = offered[0] ?? '';
    const config = EntryConfig.parse((await preview(id, 'full')).json());
    const request = validSignIn(config.visitorTypes[0] as EntryVisitorType, 'en');
    for (const extra of [
      { documents: [] },
      { returningToken: 'a'.repeat(20) },
      { booking: { code: 'ABC123' } },
    ]) {
      expect((await submit(id, 'full', { ...request, ...extra })).statusCode).toBe(400);
    }
  });
});
