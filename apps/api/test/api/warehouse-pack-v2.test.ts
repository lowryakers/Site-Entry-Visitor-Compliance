// The warehouse pack's version 2 (December 14, 2026): new Spanish wording for
// item 1 of the driver rules ("a velocidad de caminata", not "a paso de
// peatón"). It is signed text, so it ships as a new pack version (decision
// 0078): a site that started from version 1 keeps the words its drivers
// signed, sees "Pack update available", and gets the new wording, as a new
// revision, only when its owner taps Apply.
// In a database of its own: the revision and signature counts are this file's.
import { createHash } from 'node:crypto';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EntryConfig, Pack, PackUpdate, SignInResponse, SiteContent } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { canonical } from '../../src/domain/pack-updates.ts';
import { PACKS_DIR } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

isolatedDatabase('warehouse_pack_two');

const PACK = 'warehouse_manufacturing';
const OLD_ITEM_1 =
  '1. Manejaré a paso de peatón en el patio (8 km/h, 5 mph, o lo que indiquen las señales), y seguiré las señales y las indicaciones del patio.';
const NEW_ITEM_1 =
  '1. Manejaré a velocidad de caminata en el patio (8 km/h o 5 mph, o lo que indiquen las señales), y seguiré las señales y las indicaciones del patio.';
/** Version 1's content hash, as test/invariants/pack-versions.json held it. */
const V1_SHA256 = '118ae1fd21723094ea5482bfe4e63010c8a1520c4b7d33cff1ed002eb4e0448c';

const sha256 = (p: Pack) =>
  createHash('sha256')
    .update(canonical({ agreements: p.agreements, visitorTypes: p.visitorTypes }))
    .digest('hex');
const driverRules = (p: Pack) => {
  const a = p.agreements.find((x) => x.key === 'driver_rules');
  if (!a) throw new Error('no driver_rules');
  return a;
};

let db: Database;
let admin: pg.Client;
let dir: string;
let v1App: FastifyInstance;
let v2App: FastifyInstance;
let site: SignedUp;
let v1: Pack;
let v2: Pack;
let signedBody: unknown;

const get = (app: FastifyInstance, url: string, cookie?: string) =>
  app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });

/** The driver_rules revisions and what was signed, read past RLS. */
const driverRevisions = async () =>
  (
    await admin.query<{ revision: number; body: { en: string; es: string }; signatures: number }>(
      `SELECT r.revision, r.body, count(s.id)::int AS signatures
       FROM agreement_revisions r
       JOIN agreements a ON a.org_id = r.org_id AND a.id = r.agreement_id
       LEFT JOIN signatures s ON s.org_id = r.org_id AND s.agreement_revision_id = r.id
       WHERE a.key = 'driver_rules'
       GROUP BY r.revision, r.body`,
    )
  ).rows.sort((a, b) => a.revision - b.revision);

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  dir = await mkdtemp(join(tmpdir(), 'warehouse-v2-'));
  v2 = Pack.parse(JSON.parse(await readFile(join(PACKS_DIR, `${PACK}.json`), 'utf8')));
  // Version 1, rebuilt from version 2: the one sentence back, the version back.
  v1 = structuredClone(v2);
  v1.version = v2.version - 1;
  driverRules(v1).body.es = driverRules(v2).body.es.replace(NEW_ITEM_1, OLD_ITEM_1);
  const v1Dir = join(dir, 'v1');
  await cp(PACKS_DIR, v1Dir, { recursive: true });
  await writeFile(join(v1Dir, `${PACK}.json`), JSON.stringify(v1, null, 2));

  v1App = await buildServer({ db, logLevel: 'silent', packsDir: v1Dir });
  site = await signUpAndSignIn(v1App, 'Dockside Supply', PACK);
  // A driver signs the rules in Spanish, under version 1.
  const config = EntryConfig.parse((await get(v1App, `/api/entry/${site.entryToken}`)).json());
  const signed = await v1App.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    payload: validSignIn(typeByKey(config, 'driver'), 'es'),
  });
  expect(signed.statusCode, signed.body).toBe(200);
  expect(SignInResponse.parse(signed.json()).outcome).toBe('signed_in');
  signedBody = (await driverRevisions())[0]?.body;

  v2App = await buildServer({ db, logLevel: 'silent' });
}, 120_000);

afterAll(async () => {
  await v1App.close();
  await v2App.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
  await rm(dir, { recursive: true, force: true });
});

describe('warehouse pack version 2', () => {
  it('differs from version 1 by the one Spanish sentence, and version 1 is exactly what sites started from', () => {
    expect(sha256(v1)).toBe(V1_SHA256);
    expect(driverRules(v2).body.es).toContain(NEW_ITEM_1);
    expect(driverRules(v2).body.es).not.toContain('paso de peatón');
    expect(driverRules(v2).body.en).toBe(driverRules(v1).body.en);
  });

  it('leaves an existing site, and the wording its driver signed, unchanged until the owner applies it', async () => {
    expect(signedBody).toEqual(driverRules(v1).body);
    // The new release is running: the QR code and the record are as they were.
    const live = EntryConfig.parse((await get(v2App, `/api/entry/${site.entryToken}`)).json());
    const before = EntryConfig.parse((await get(v1App, `/api/entry/${site.entryToken}`)).json());
    expect(live).toEqual(before);
    expect(await driverRevisions()).toEqual([
      { revision: 1, body: driverRules(v1).body, signatures: 1 },
    ]);

    const update = PackUpdate.parse(
      (await get(v2App, '/api/staff/pack-update', site.cookie)).json(),
    );
    expect(update).toMatchObject({ status: 'available', fromVersion: 1, toVersion: 2 });
    if (update.status !== 'available') return;
    expect(update.changes.map((c) => [c.kind, c.subject.en, c.outcome])).toEqual([
      ['agreement_reworded', driverRules(v2).title.en, 'apply'],
    ]);

    const applied = await v2App.inject({
      method: 'POST',
      url: '/api/staff/pack-update',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { fromVersion: 1, toVersion: 2 },
    });
    expect(applied.statusCode, applied.body).toBe(200);
    // A new revision with the new words; the signature keeps the old ones.
    expect(await driverRevisions()).toEqual([
      { revision: 1, body: driverRules(v1).body, signatures: 1 },
      { revision: 2, body: driverRules(v2).body, signatures: 0 },
    ]);
    const content = SiteContent.parse((await get(v2App, '/api/staff/content', site.cookie)).json());
    expect(content.agreements.find((a) => a.key === 'driver_rules')).toMatchObject({
      revision: 2,
      body: driverRules(v2).body,
    });
  });
});
