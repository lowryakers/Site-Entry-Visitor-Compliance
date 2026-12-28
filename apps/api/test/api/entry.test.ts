import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  ErrorResponse,
  hasLeanSetup,
  LANGUAGES,
  packContent,
  SETUPS,
  SignInResponse,
  VisitPass,
  type Pack,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { first, typeByKey, validSignIn } from '../support/sign-in.ts';
import { fromOurSite } from '../support/http.ts';

const packs = loadPacks();
const starter = packs.get('starter') as Pack;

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

const newCustomer = (pack: Pack = starter) =>
  createCustomer(db, {
    organizationName: 'Acme Foods',
    locationName: 'Plant 1',
    timezone: 'America/Denver',
    pack,
  });

// Each test signs in from its own address, so rate limits never couple tests.
let ip = 0;
const nextIp = () => `10.0.${Math.floor(++ip / 250)}.${ip % 250}`;

async function config(c: CreatedCustomer) {
  const res = await app.inject({
    method: 'GET',
    url: `/api/entry/${c.entryToken}`,
    remoteAddress: nextIp(),
  });
  expect(res.statusCode).toBe(200);
  return EntryConfig.parse(res.json());
}

const signIn = (c: CreatedCustomer, body: unknown, remoteAddress = nextIp()) =>
  app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${c.entryToken}/visits`,
    payload: body as object,
    remoteAddress,
  });

const errorCode = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

describe('every visitor type in every pack and setup, in every language', () => {
  const cases = [...packs.values()].flatMap((pack) =>
    (hasLeanSetup(pack) ? SETUPS : (['full'] as const)).flatMap((setup) =>
      packContent(pack, setup).visitorTypes.flatMap((t) =>
        LANGUAGES.map((lang) => [pack.id, setup, t.key, lang] as const),
      ),
    ),
  );

  it.each(cases)(
    '%s (%s) / %s / %s signs in and records exactly what was signed',
    async (packId, setup, typeKey, language) => {
      const pack = packs.get(packId);
      if (!pack) throw new Error(`no pack ${packId}`);
      const c = await createCustomer(db, {
        organizationName: 'Acme Foods',
        locationName: 'Plant 1',
        timezone: 'America/Denver',
        pack,
        setup,
      });
      const type = typeByKey(await config(c), typeKey);
      const expected = packContent(pack, setup).visitorTypes.find((t) => t.key === typeKey);
      expect(type.questions.map((q) => q.key)).toEqual(expected?.questions.map((q) => q.key));
      expect(type.agreements.map((a) => a.key)).toEqual(expected?.agreements);

      const res = await signIn(c, validSignIn(type, language));
      expect(res.statusCode).toBe(200);
      const body = SignInResponse.parse(res.json());
      if (body.outcome !== 'signed_in') throw new Error('expected signed_in');
      expect(body.pass.visitorName).toBe('Ana Ruiz');

      const recorded = await withTenant(db, c.orgId, (tx) =>
        tx
          .selectFrom('signatures')
          .select(['agreement_revision_id', 'language', 'content_sha256', 'method'])
          .execute(),
      );
      expect(recorded.map((s) => s.agreement_revision_id).sort()).toEqual(
        type.agreements.map((a) => a.revisionId).sort(),
      );
      for (const s of recorded) {
        const shown = type.agreements.find((a) => a.revisionId === s.agreement_revision_id);
        expect(s.content_sha256).toBe(shown?.contentHash[s.language as 'en' | 'es']);
        expect(s.language).toBe(language);
      }
    },
  );
});

describe('entry tokens', () => {
  it('an unknown token is simply not found', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/entry/AAAAAAAAAAAAAAAAAAAAAAAA' });
    expect(res.statusCode).toBe(404);
    expect(errorCode(res)).toBe('not_found');
  });

  it('a revoked token stops working', async () => {
    const c = await newCustomer();
    await withTenant(db, c.orgId, (tx) =>
      tx
        .updateTable('entry_points')
        .set({ revoked_at: new Date() })
        .where('token_hash', '=', hashToken(c.entryToken))
        .execute(),
    );
    const res = await app.inject({ method: 'GET', url: `/api/entry/${c.entryToken}` });
    expect(res.statusCode).toBe(404);
  });

  it('one customer’s token cannot sign in to another customer’s visitor type', async () => {
    const a = await newCustomer();
    const b = await newCustomer();
    const typeOfB = typeByKey(await config(b), 'driver');
    const res = await signIn(a, validSignIn(typeOfB, 'en'));
    expect(res.statusCode).toBe(400);
  });
});

describe('agreements', () => {
  it('a signature against wording other than what was offered is refused', async () => {
    const c = await newCustomer();
    const request = validSignIn(typeByKey(await config(c), 'contractor'), 'en');
    first(request.signatures).contentHash = 'a'.repeat(64);
    const res = await signIn(c, request);
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('agreement_changed');
  });

  it('re-issuing an agreement while a visitor is reading it refuses their sign-in, not their old wording', async () => {
    const c = await newCustomer();
    const request = validSignIn(typeByKey(await config(c), 'contractor'), 'en');
    await withTenant(db, c.orgId, async (tx) => {
      const a = await tx
        .selectFrom('agreements')
        .select('id')
        .where('key', '=', 'site_rules')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('agreement_revisions')
        .values({
          org_id: c.orgId,
          agreement_id: a.id,
          revision: 2,
          title: JSON.stringify({ en: 'Site rules' }),
          body: JSON.stringify({ en: 'New wording.' }),
        })
        .execute();
    });
    const res = await signIn(c, request);
    expect(res.statusCode).toBe(409);
    expect(errorCode(res)).toBe('agreement_changed');
  });

  it('a required agreement cannot be skipped', async () => {
    const c = await newCustomer();
    const request = validSignIn(typeByKey(await config(c), 'guest'), 'en');
    request.signatures = request.signatures.slice(1);
    const res = await signIn(c, request);
    expect(res.statusCode).toBe(400);
  });

  it('is shown in English, and signed in English, when it has no Spanish wording', async () => {
    const c = await newCustomer();
    await withTenant(db, c.orgId, async (tx) => {
      const a = await tx
        .selectFrom('agreements')
        .select('id')
        .where('key', '=', 'site_rules')
        .executeTakeFirstOrThrow();
      await tx
        .insertInto('agreement_revisions')
        .values({
          org_id: c.orgId,
          agreement_id: a.id,
          revision: 2,
          title: JSON.stringify({ en: 'Site rules' }),
          body: JSON.stringify({ en: 'English only.' }),
        })
        .execute();
    });
    const type = typeByKey(await config(c), 'driver');
    expect(type.agreements[0]?.contentHash.es).toBeUndefined();
    const res = await signIn(c, validSignIn(type, 'es'));
    expect(res.statusCode).toBe(200);
    const langs = await withTenant(db, c.orgId, (tx) =>
      tx.selectFrom('signatures').select('language').execute(),
    );
    expect(langs).toEqual([{ language: 'en' }]);
  });

  it('records a drawn signature as drawn, and refuses anything but path data', async () => {
    const c = await newCustomer();
    const type = typeByKey(await config(c), 'driver');
    const drawn = validSignIn(type, 'en');
    first(drawn.signatures).drawing = 'M10 20 L30 40 L50.5 60';
    expect((await signIn(c, drawn)).statusCode).toBe(200);
    const methods = await withTenant(db, c.orgId, (tx) =>
      tx.selectFrom('signatures').select('method').execute(),
    );
    expect(methods).toEqual([{ method: 'drawn' }]);

    const hostile = validSignIn(type, 'en');
    first(hostile.signatures).drawing = '<script>alert(1)</script>';
    expect((await signIn(c, hostile)).statusCode).toBe(400);
  });
});

describe('questions', () => {
  it('a failed screening question stops entry, shows the site’s message, and is recorded', async () => {
    const c = await newCustomer();
    const request = validSignIn(typeByKey(await config(c), 'guest'), 'es');
    request.answers.illness = 'yes';
    const res = await signIn(c, request);
    const body = SignInResponse.parse(res.json());
    expect(body.outcome).toBe('blocked');
    if (body.outcome === 'blocked') expect(body.message.es).toContain('no entre');
    const [visits, audit] = await withTenant(db, c.orgId, async (tx) => [
      await tx.selectFrom('visits').select('id').execute(),
      await tx
        .selectFrom('audit_log')
        .select('action')
        .where('action', '=', 'visit.blocked')
        .execute(),
    ]);
    expect(visits).toEqual([]);
    expect(audit).toHaveLength(1);
  });

  it('refuses answers to questions that do not exist, or choices not offered', async () => {
    const c = await newCustomer();
    const type = typeByKey(await config(c), 'driver');
    expect(
      (
        await signIn(c, {
          ...validSignIn(type, 'en'),
          answers: { ...validSignIn(type, 'en').answers, extra: 'x' },
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (await signIn(c, { ...validSignIn(type, 'en'), answers: { purpose: 'smuggling' } }))
        .statusCode,
    ).toBe(400);
  });

  it('keeps the question as it was asked alongside the answer', async () => {
    const c = await newCustomer();
    await signIn(c, validSignIn(typeByKey(await config(c), 'contractor'), 'en'));
    const visit = await withTenant(db, c.orgId, (tx) =>
      tx.selectFrom('visits').select('answers').executeTakeFirstOrThrow(),
    );
    expect(visit.answers).toContainEqual({
      key: 'work_area',
      label: { en: 'Where will you be working?', es: '¿Dónde va a trabajar?' },
      answer: 'Line 3',
    });
  });
});

it('keeps a chosen option’s wording with the answer', async () => {
  const c = await newCustomer();
  await signIn(c, validSignIn(typeByKey(await config(c), 'driver'), 'en'));
  const visit = await withTenant(db, c.orgId, (tx) =>
    tx.selectFrom('visits').select('answers').executeTakeFirstOrThrow(),
  );
  expect(visit.answers).toContainEqual({
    key: 'purpose',
    label: { en: 'Are you picking up or delivering?', es: '¿Viene a recoger o a entregar?' },
    answer: 'pickup',
    answerLabel: { en: 'Pick-up', es: 'Recoger' },
  });
});

describe('people and visits', () => {
  it('a returning visitor with the same email is one person; signing in again closes the earlier visit as replaced', async () => {
    const c = await newCustomer();
    const type = typeByKey(await config(c), 'contractor');
    const person = { firstName: 'Ana', lastName: 'Ruiz', email: 'Ana.Ruiz@Example.com' };
    await signIn(c, validSignIn(type, 'en', person));
    await signIn(c, validSignIn(type, 'en', { ...person, email: 'ana.ruiz@example.com' }));
    const rows = await withTenant(db, c.orgId, async (tx) => ({
      people: await tx.selectFrom('people').select('id').execute(),
      visits: await tx
        .selectFrom('visits')
        .select('signed_out_method')
        .orderBy('signed_in_at')
        .execute(),
    }));
    expect(rows.people).toHaveLength(1);
    expect(rows.visits.map((v) => v.signed_out_method)).toEqual(['replaced', null]);
  });

  it('the same email at two customers is two separate people', async () => {
    const a = await newCustomer();
    const b = await newCustomer();
    const person = { firstName: 'Ana', lastName: 'Ruiz', email: 'ana@example.com' };
    await signIn(a, validSignIn(typeByKey(await config(a), 'driver'), 'en', person));
    await signIn(b, validSignIn(typeByKey(await config(b), 'driver'), 'en', person));
    const count = async (orgId: string) =>
      withTenant(db, orgId, (tx) => tx.selectFrom('people').select('id').execute()).then(
        (r) => r.length,
      );
    expect([await count(a.orgId), await count(b.orgId)]).toEqual([1, 1]);
  });
});

describe('the phone pass', () => {
  async function signedIn(c: CreatedCustomer) {
    const body = SignInResponse.parse(
      (await signIn(c, validSignIn(typeByKey(await config(c), 'driver'), 'en'))).json(),
    );
    if (body.outcome !== 'signed_in') throw new Error('expected signed_in');
    return body.passToken;
  }

  it('shows the visit, and signs the visitor out, once', async () => {
    const c = await newCustomer();
    const pass = await signedIn(c);
    const url = `/api/entry/${c.entryToken}/passes/${pass}`;
    expect(
      VisitPass.parse((await app.inject({ method: 'GET', url })).json()).signedOutAt,
    ).toBeNull();

    const out = VisitPass.parse(
      (await app.inject({ method: 'POST', headers: fromOurSite, url: `${url}/sign-out` })).json(),
    );
    expect(out.signedOutAt).not.toBeNull();
    const again = VisitPass.parse(
      (await app.inject({ method: 'POST', headers: fromOurSite, url: `${url}/sign-out` })).json(),
    );
    expect(again.signedOutAt).toBe(out.signedOutAt);

    const rows = await withTenant(db, c.orgId, async (tx) => ({
      visits: await tx.selectFrom('visits').select('signed_out_method').execute(),
      audit: await tx
        .selectFrom('audit_log')
        .select('action')
        .where('action', '=', 'visit.signed_out')
        .execute(),
    }));
    expect(rows.visits).toEqual([{ signed_out_method: 'self' }]);
    expect(rows.audit).toHaveLength(1);
  });

  it('a pass does not work through another customer’s QR code', async () => {
    const a = await newCustomer();
    const b = await newCustomer();
    const pass = await signedIn(a);
    const res = await app.inject({
      method: 'GET',
      url: `/api/entry/${b.entryToken}/passes/${pass}`,
    });
    // As a pass that never existed, or one that ended (decision 0130).
    expect(res.statusCode).toBe(410);
  });
});

it('stops one address from scripting sign-ins', async () => {
  const c = await newCustomer();
  const address = `10.9.${randomUUID().slice(0, 2).replace(/\D/g, '1')}.1`;
  const codes: number[] = [];
  for (let i = 0; i < 31; i++) codes.push((await signIn(c, {}, address)).statusCode);
  expect(codes.slice(0, 30).every((s) => s === 400)).toBe(true);
  expect(codes[30]).toBe(429);
});

it('offers agreements in the order the site chose, not alphabetically', async () => {
  const c = await newCustomer();
  const guest = typeByKey(await config(c), 'guest');
  const fromPack = starter.visitorTypes.find((t) => t.key === 'guest')?.agreements;
  expect(guest.agreements.map((a) => a.key)).toEqual(fromPack);
});

describe('conditional questions', () => {
  const food = packs.get('food_plant') as Pack;
  const driver = async () => {
    const c = await newCustomer(food);
    return { c, type: typeByKey(await config(c), 'driver') };
  };

  it('are not asked, and not recorded, when their condition is not met', async () => {
    const { c, type } = await driver();
    const request = validSignIn(type, 'en');
    request.answers = { ...request.answers, enters_building: 'no' };
    delete request.answers.illness;
    expect((await signIn(c, request)).statusCode).toBe(200);
    const visit = await withTenant(db, c.orgId, (tx) =>
      tx.selectFrom('visits').select('answers').executeTakeFirstOrThrow(),
    );
    expect((visit.answers as { key: string }[]).map((a) => a.key)).not.toContain('illness');
  });

  it('refuse an answer to a question that was not asked', async () => {
    const { c, type } = await driver();
    const request = validSignIn(type, 'en');
    request.answers = { ...request.answers, enters_building: 'no', illness: 'no' };
    expect((await signIn(c, request)).statusCode).toBe(400);
  });

  it('are asked, and can stop entry, when their condition is met', async () => {
    const { c, type } = await driver();
    const request = validSignIn(type, 'en');
    request.answers = { ...request.answers, enters_building: 'yes' };
    delete request.answers.illness;
    expect((await signIn(c, request)).statusCode).toBe(400); // now required
    request.answers.illness = 'yes';
    const body = SignInResponse.parse((await signIn(c, request)).json());
    expect(body.outcome).toBe('blocked');
  });
});

it('tells the page when it is a shared kiosk, so nothing is remembered between visitors', async () => {
  const c = await newCustomer();
  expect((await config(c)).site.kiosk).toBe(false);
  const kioskToken = 'kiosk_test_token_' + randomUUID().replace(/-/g, '').slice(0, 12);
  await withTenant(db, c.orgId, (tx) =>
    tx
      .insertInto('entry_points')
      .values({
        org_id: c.orgId,
        location_id: c.locationId,
        kind: 'kiosk',
        label: 'Lobby tablet',
        token: kioskToken,
        token_hash: hashToken(kioskToken),
      })
      .execute(),
  );
  const res = await app.inject({ method: 'GET', url: `/api/entry/${kioskToken}` });
  expect(EntryConfig.parse(res.json()).site.kiosk).toBe(true);
});
