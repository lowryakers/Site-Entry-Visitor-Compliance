// "Pack update available" (decision 0072). A site starts from a pack; the pack
// changes; the site sees the changes in Setup and nothing else happens until
// an owner or admin applies them. Applying adds rows (a new agreement
// revision, a new question, a new visitor type) and never edits evidence.
// In a database of its own, so the whole-database proof sees this file's rows alone.
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  EntryConfig,
  ErrorResponse,
  Pack,
  PackUpdate,
  PackUpdateApplied,
  SiteContent,
  SignInResponse,
  type PackChange,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { packUpdate } from '../../src/domain/pack-updates.ts';
import { createCustomer } from '../../src/domain/setup.ts';
import { loadPacks, PACKS_DIR } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { first, typeByKey, validSignIn } from '../support/sign-in.ts';

isolatedDatabase('pack_updates');

let db: Database;
let admin: pg.Client;
let dir: string;
let v1App: FastifyInstance;
let v2App: FastifyInstance;
let site: SignedUp;

/** The general pack, version 2: one of every kind of change. */
function version2(v1: Pack): Pack {
  const v2 = structuredClone(v1);
  v2.version = v1.version + 1;
  const agreement = (key: string) => {
    const a = v2.agreements.find((x) => x.key === key);
    if (!a) throw new Error(key);
    return a;
  };
  const type = (key: string) => {
    const t = v2.visitorTypes.find((x) => x.key === key);
    if (!t) throw new Error(key);
    return t;
  };
  // New wording for an agreement the site left alone: applied as revision 2.
  agreement('site_rules').body = {
    en: `${agreement('site_rules').body.en}\n6. Keep phones in your pocket on the floor.`,
    es: `${agreement('site_rules').body.es}\n6. Guarde el teléfono en el bolsillo en la planta.`,
  };
  // New wording for one the site reworded itself: the site's own is kept.
  agreement('confidentiality').body = {
    en: 'Pack wording v2.',
    es: 'Texto del paquete v2.',
  };
  // A setting: applied, without a new revision.
  Object.assign(agreement('confidentiality'), { reuse: 'until_changed' });
  v2.agreements.push({
    key: 'photo_rules',
    requireSignature: true,
    essential: false,
    reuse: 'every_visit',
    reuseMonths: null,
    title: { en: 'Photos', es: 'Fotos' },
    body: { en: 'No photos on the floor.', es: 'No tome fotos en la planta.' },
  });
  const guest = type('guest');
  guest.agreements.push('photo_rules');
  const illness = first(guest.questions);
  illness.label = { en: 'Sick in the last 48 hours?', es: '¿Enfermo en las últimas 48 horas?' };
  guest.questions.push({
    key: 'escort',
    type: 'text',
    label: { en: 'Who is walking with you?', es: '¿Quién le acompaña?' },
    required: false,
    maxLength: 80,
    essential: false,
  });
  const contractor = type('contractor');
  contractor.questions = contractor.questions.filter((q) => q.key !== 'hot_work');
  type('driver').name = { en: 'Truck driver', es: 'Conductor de camión' };
  v2.visitorTypes.push({
    key: 'auditor',
    name: { en: 'Auditor', es: 'Auditor' },
    questions: [],
    agreements: ['site_rules', 'photo_rules'],
    documents: [],
  });
  return Pack.parse(v2);
}

async function packsDir(name: string, starter: Pack): Promise<string> {
  const to = join(dir, name);
  await cp(PACKS_DIR, to, { recursive: true });
  await writeFile(join(to, 'starter.json'), JSON.stringify(starter, null, 2));
  return to;
}

/** Every table in every schema, its rows and a hash of them, read past RLS. */
async function everyRow(): Promise<Record<string, string>> {
  const tables = await admin.query<{ name: string }>(`
    SELECT format('%I.%I', table_schema, table_name) AS name
    FROM information_schema.tables
    WHERE table_type = 'BASE TABLE' AND table_schema NOT IN ('pg_catalog', 'information_schema')
    ORDER BY 1`);
  const out: Record<string, string> = {};
  for (const { name } of tables.rows) {
    const r = await admin.query<{ hash: string }>(
      `SELECT count(*) || ':' || md5(coalesce(string_agg(t::text, '|' ORDER BY t::text), '')) AS hash FROM ${name} t`,
    );
    out[name] = first(r.rows).hash;
  }
  return out;
}

const get = (app: FastifyInstance, url: string, cookie?: string) =>
  app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
const send = (
  app: FastifyInstance,
  method: 'POST' | 'PUT',
  url: string,
  cookie: string,
  payload: object,
) => app.inject({ method, url, headers: { ...fromOurSite, cookie }, payload });

const outcomes = (changes: PackChange[]) =>
  Object.fromEntries(
    changes.map((c) => [
      `${c.kind} ${c.typeName ? `${c.typeName.en}: ` : ''}${c.subject.en}`,
      c.outcome,
    ]),
  );

let v1: Pack;
let v2: Pack;
let before: Record<string, string>;
let revisionsBefore: { id: string; revision: number; body: unknown }[];

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  dir = await mkdtemp(join(tmpdir(), 'pack-updates-'));
  v1 = Pack.parse(JSON.parse(await readFile(join(PACKS_DIR, 'starter.json'), 'utf8')));
  v2 = version2(v1);
  v1App = await buildServer({
    db,
    logLevel: 'silent',
    packsDir: await packsDir('v1', v1),
  });
  site = await signUpAndSignIn(v1App, 'Update Foods');
  const content = SiteContent.parse((await get(v1App, '/api/staff/content', site.cookie)).json());
  // The site rewords one agreement itself.
  const confidentiality = content.agreements.find((a) => a.key === 'confidentiality');
  if (!confidentiality) throw new Error('no confidentiality agreement');
  const reworded = await send(
    v1App,
    'POST',
    `/api/staff/agreements/${confidentiality.id}/revisions`,
    site.cookie,
    { title: confidentiality.title, body: { en: 'Our own words.', es: 'Nuestras palabras.' } },
  );
  expect(reworded.statusCode, reworded.body).toBe(200);
  // A visitor signs the current site rules: evidence the update must not touch.
  const config = EntryConfig.parse((await get(v1App, `/api/entry/${site.entryToken}`)).json());
  const signed = await v1App.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    payload: validSignIn(typeByKey(config, 'driver'), 'en'),
  });
  expect(signed.statusCode, signed.body).toBe(200);
  expect(SignInResponse.parse(signed.json()).outcome).toBe('signed_in');
  revisionsBefore = (
    await admin.query<{ id: string; revision: number; body: unknown }>(
      `SELECT id, revision, body FROM agreement_revisions ORDER BY id`,
    )
  ).rows;
  before = await everyRow();
  // The pack changes: a new release starts with version 2 of it.
  v2App = await buildServer({
    db,
    logLevel: 'silent',
    packsDir: await packsDir('v2', v2),
  });
}, 120_000);

afterAll(async () => {
  await v1App.close();
  await v2App.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
  await rm(dir, { recursive: true, force: true });
});

describe('a new pack version', () => {
  it('changes nothing on a live site by itself: start-up, the QR code, Setup and the update list', async () => {
    const qr = await get(v2App, `/api/entry/${site.entryToken}`);
    expect(qr.statusCode).toBe(200);
    const live = EntryConfig.parse(qr.json());
    const v1qr = EntryConfig.parse((await get(v1App, `/api/entry/${site.entryToken}`)).json());
    expect(live).toEqual(v1qr);
    expect((await get(v2App, '/api/staff/content', site.cookie)).statusCode).toBe(200);
    expect((await get(v2App, '/api/staff/pack-update', site.cookie)).statusCode).toBe(200);
    // Every row of every table, as it was before the new version started.
    expect(await everyRow()).toEqual(before);
  });

  it('shows each change, and what applying would do with it', async () => {
    const res = await get(v2App, '/api/staff/pack-update', site.cookie);
    const update = PackUpdate.parse(res.json());
    expect(update.status).toBe('available');
    if (update.status !== 'available') return;
    expect(update).toMatchObject({ fromVersion: v1.version, toVersion: v2.version });
    expect(outcomes(update.changes)).toEqual({
      'agreement_reworded Site rules': 'apply',
      'agreement_reworded Confidentiality': 'yours',
      'agreement_settings Confidentiality': 'apply',
      'agreement_added Photos': 'apply',
      'question_changed Guest: Sick in the last 48 hours?': 'apply',
      'question_added Guest: Who is walking with you?': 'apply',
      'type_agreement_added Guest: Photos': 'apply',
      'question_removed Contractor: Will your work involve welding, cutting or open flame?': 'kept',
      'type_renamed Driver: Truck driver': 'apply',
      'type_added Auditor': 'apply',
    });
  });

  it('is for owners and admins: plain staff are refused', async () => {
    const staff = await staffMemberOf(db, site);
    expect((await get(v2App, '/api/staff/pack-update', staff)).statusCode).toBe(403);
    expect(
      (await send(v2App, 'POST', '/api/staff/pack-update', staff, { fromVersion: 1, toVersion: 2 }))
        .statusCode,
    ).toBe(403);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await get(v2App, '/api/staff/pack-update', adminCookie)).statusCode).toBe(200);
    expect((await get(v2App, '/api/staff/pack-update')).statusCode).toBe(401);
  });

  it('refuses an update other than the one shown', async () => {
    const res = await send(v2App, 'POST', '/api/staff/pack-update', site.cookie, {
      fromVersion: v1.version,
      toVersion: v2.version + 1,
    });
    expect(res.statusCode).toBe(409);
    expect(ErrorResponse.parse(res.json()).error.code).toBe('pack_update_changed');
  });

  it('when applied, adds new rows and leaves every earlier revision and signature as it was', async () => {
    const res = await send(v2App, 'POST', '/api/staff/pack-update', site.cookie, {
      fromVersion: v1.version,
      toVersion: v2.version,
    });
    expect(res.statusCode, res.body).toBe(200);
    const applied = PackUpdateApplied.parse(res.json());
    expect(applied).toMatchObject({ applied: 8, kept: 2 });
    expect(applied.update).toEqual({ status: 'current', packName: v2.name, version: v2.version });

    // Every revision that existed is still there, word for word.
    const revisionsAfter = (
      await admin.query<{ id: string; revision: number; body: unknown }>(
        `SELECT id, revision, body FROM agreement_revisions ORDER BY id`,
      )
    ).rows;
    for (const r of revisionsBefore) expect(revisionsAfter).toContainEqual(r);
    // Site rules: a new revision. Photos: a new agreement. Confidentiality: none.
    expect(revisionsAfter).toHaveLength(revisionsBefore.length + 2);
    const signatures = await admin.query<{ revision: number }>(
      `SELECT r.revision FROM signatures s JOIN agreement_revisions r ON r.id = s.agreement_revision_id`,
    );
    expect(signatures.rows.map((r) => r.revision)).toEqual([1]);

    const content = SiteContent.parse((await get(v2App, '/api/staff/content', site.cookie)).json());
    const agreement = (key: string) => content.agreements.find((a) => a.key === key);
    expect(agreement('site_rules')).toMatchObject({ revision: 2, body: v2.agreements[0]?.body });
    expect(agreement('confidentiality')).toMatchObject({
      revision: 2,
      body: { en: 'Our own words.', es: 'Nuestras palabras.' },
      reuse: 'until_changed',
    });
    expect(agreement('photo_rules')).toMatchObject({ revision: 1 });
    const type = (key: string) => content.visitorTypes.find((t) => t.key === key);
    expect(type('driver')?.name).toEqual({ en: 'Truck driver', es: 'Conductor de camión' });
    expect(type('guest')?.questions.map((q) => q.key)).toEqual(['illness', 'escort']);
    expect(type('guest')?.agreementIds).toHaveLength(3);
    // Removed from the pack, kept on the site.
    expect(type('contractor')?.questions.map((q) => q.key)).toContain('hot_work');
    expect(type('auditor')?.agreementIds).toEqual([
      agreement('site_rules')?.id,
      agreement('photo_rules')?.id,
    ]);

    // The QR code now offers the new wording, in both languages.
    const qr = EntryConfig.parse((await get(v2App, `/api/entry/${site.entryToken}`)).json());
    expect(typeByKey(qr, 'auditor').agreements.map((a) => a.title)).toEqual([
      { en: 'Site rules', es: 'Reglas del sitio' },
      { en: 'Photos', es: 'Fotos' },
    ]);

    // Recorded: the new starting point, and who applied what.
    const baselines = await admin.query<{ pack_version: number; reason: string }>(
      `SELECT pack_version, reason FROM pack_baselines ORDER BY created_at`,
    );
    expect(baselines.rows.slice(-2)).toEqual([
      { pack_version: v1.version, reason: 'sign_up' },
      { pack_version: v2.version, reason: 'update' },
    ]);
    const audit = await admin.query<{ actor_type: string }>(
      `SELECT actor_type FROM audit_log WHERE action = 'pack.updated'`,
    );
    expect(audit.rows).toEqual([{ actor_type: 'user' }]);

    // A second tap finds nothing to apply.
    const again = await send(v2App, 'POST', '/api/staff/pack-update', site.cookie, {
      fromVersion: v1.version,
      toVersion: v2.version,
    });
    expect(again.statusCode).toBe(409);
  });
});

describe('what is not offered', () => {
  const v2Packs = () => {
    const packs = new Map(loadPacks());
    return packs;
  };

  it('a lean site, when the new version changes nothing but what lean leaves out', async () => {
    const food = first([...loadPacks().values()].filter((p) => p.id === 'food_plant'));
    const changed = structuredClone(food);
    changed.version += 1;
    const extra = changed.agreements.find((a) => !a.essential);
    if (!extra) throw new Error('the food pack has no non-essential agreement');
    extra.body = { en: 'Changed.', es: 'Cambiado.' };
    const { orgId } = await createCustomer(db, {
      organizationName: 'Lean Co',
      locationName: 'Plant',
      timezone: 'America/Denver',
      pack: food,
      setup: 'lean',
    });
    const packs = v2Packs();
    packs.set('food_plant', Pack.parse(changed));
    const update = await withTenant(db, orgId, (tx) => packUpdate(tx, packs));
    expect(update).toEqual({ status: 'current', packName: food.name, version: food.version });
  });

  it('a site whose starting content was not recorded: unknown, never guessed', async () => {
    const { orgId } = await createCustomer(db, {
      organizationName: 'Old Co',
      locationName: 'Plant',
      timezone: 'America/Denver',
      pack: v1,
    });
    // What the backfill writes for a site set up before decision 0072.
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('pack_baselines')
        .values({ org_id: orgId, pack_id: 'starter', pack_version: 1, reason: 'backfill' })
        .execute(),
    );
    const packs = v2Packs();
    packs.set('starter', v2);
    expect(await withTenant(db, orgId, (tx) => packUpdate(tx, packs))).toEqual({
      status: 'unknown',
    });
  });
});
