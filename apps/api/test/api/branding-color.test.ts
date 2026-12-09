// A site's brand color and welcome line: checked on the server, saved by owners
// and admins only, audited, and shown only to that site's visitors.
import { Branding, EntryConfig, ErrorResponse, type BrandingUpdate } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const save = (site: SignedUp, payload: BrandingUpdate, cookie = site.cookie) =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/branding',
    headers: { ...fromOurSite, cookie },
    payload,
  });
const read = async (site: SignedUp) =>
  Branding.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/branding',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
const entryConfig = async (site: SignedUp) =>
  EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
const messageOf = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.message;

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  return rows[0]?.org_id ?? '';
}
const auditOf = async (site: SignedUp) =>
  withTenant(db, await orgOf(site), (tx) =>
    tx
      .selectFrom('audit_log')
      .select(['action', 'data'])
      .where('action', 'in', [
        'brand_color.changed',
        'brand_color.reset',
        'welcome.changed',
        'welcome.reset',
      ])
      // One save's rows share its transaction's time; within it, by action.
      .orderBy('occurred_at')
      .orderBy('action')
      .execute(),
  );

describe('the brand color', () => {
  it.each(['#1a73e8', '1A73E8', ' #1A73E8 '])('accepts %j and stores #1A73E8', async (input) => {
    const site = await signUpAndSignIn(app);
    const res = await save(site, { brandColor: input });
    expect(res.statusCode).toBe(200);
    expect(Branding.parse(res.json()).brandColor).toBe('#1A73E8');
  });

  it.each(['#abc', 'red', 'rgb(0,0,0)', '#1A73E8FF', '', '#GGGGGG'])(
    'refuses %j',
    async (input) => {
      const site = await signUpAndSignIn(app);
      const res = await save(site, { brandColor: input });
      expect(res.statusCode).toBe(400);
      expect(messageOf(res)).toBe('Enter a color like #1A73E8.');
    },
  );

  it.each(['#FF0000', '#7F7F7F'])(
    'refuses %s, hard to read with either text, and suggests a shade',
    async (input) => {
      const site = await signUpAndSignIn(app);
      const res = await save(site, { brandColor: input });
      expect(res.statusCode).toBe(400);
      expect(messageOf(res)).toMatch(
        /^This color is hard to read with either white or dark text\. Try #[0-9A-F]{6}, or pick a darker or lighter shade\.$/,
      );
      expect((await read(site)).brandColor).toBeNull();
    },
  );

  it('is for owners and admins: the staff role gets 403', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    expect((await save(site, { brandColor: '#1A73E8' }, staff)).statusCode).toBe(403);
  });
});

describe('the welcome line', () => {
  it('is stored trimmed, with an empty Spanish as none', async () => {
    const site = await signUpAndSignIn(app);
    const res = await save(site, { welcome: { en: '  Welcome   to Ruiz  ', es: ' ' } });
    expect(Branding.parse(res.json()).welcome).toEqual({ en: 'Welcome to Ruiz' });
  });

  it.each([
    [{ en: 'a'.repeat(141) }, 'Keep the welcome line to 140 characters.'],
    [{ en: '<b>Hi</b>' }, 'The welcome line is plain text: no links or HTML.'],
    [{ en: 'See https://x.com' }, 'The welcome line is plain text: no links or HTML.'],
    [{ en: 'Welcome\nin' }, 'Keep the welcome line on one line.'],
    [{ en: '', es: 'Bienvenido' }, 'Write the welcome line in English first.'],
  ])('refuses %j', async (welcome, message) => {
    const site = await signUpAndSignIn(app);
    const res = await save(site, { welcome });
    expect(res.statusCode).toBe(400);
    expect(messageOf(res)).toBe(message);
  });
});

describe('saving', () => {
  it('leaves out what is not sent, resets with null, and keeps no empty row', async () => {
    const site = await signUpAndSignIn(app);
    await save(site, { brandColor: '#1A73E8' });
    await save(site, { welcome: { en: 'Welcome', es: 'Bienvenido' } });
    expect(await read(site)).toMatchObject({
      brandColor: '#1A73E8',
      welcome: { en: 'Welcome', es: 'Bienvenido' },
    });
    await save(site, { brandColor: null });
    expect((await read(site)).welcome).toEqual({ en: 'Welcome', es: 'Bienvenido' });
    await save(site, { welcome: null });
    expect(await read(site)).toMatchObject({ brandColor: null, welcome: null });
    const rows = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('org_branding').select('org_id').execute(),
    );
    expect(rows).toEqual([]);
  });

  it('audits each real change once, never the words, and nothing for the same values', async () => {
    const site = await signUpAndSignIn(app);
    await save(site, { brandColor: '#1A73E8', welcome: { en: 'Welcome' } });
    await save(site, { brandColor: '#1a73e8', welcome: { en: 'Welcome ' } }); // the same
    await save(site, { brandColor: '#0F766E', welcome: { en: 'Hi', es: 'Hola' } });
    await save(site, { brandColor: null, welcome: null });
    const audit = await auditOf(site);
    expect(audit).toEqual([
      { action: 'brand_color.changed', data: { from: null, to: '#1A73E8' } },
      { action: 'welcome.changed', data: { languages: ['en'] } },
      { action: 'brand_color.changed', data: { from: '#1A73E8', to: '#0F766E' } },
      { action: 'welcome.changed', data: { languages: ['en', 'es'] } },
      { action: 'brand_color.reset', data: { from: '#0F766E' } },
      { action: 'welcome.reset', data: {} },
    ]);
    expect(JSON.stringify(audit)).not.toMatch(/Welcome|Hola/);
  });
});

describe('visitors', () => {
  it('see their own site’s color and welcome, and never another site’s', async () => {
    const a = await signUpAndSignIn(app, 'Site A');
    const b = await signUpAndSignIn(app, 'Site B');
    await save(a, { brandColor: '#1A73E8', welcome: { en: 'Welcome to A' } });
    expect((await entryConfig(a)).site).toMatchObject({
      brandColor: '#1A73E8',
      welcome: { en: 'Welcome to A' },
    });
    expect((await entryConfig(b)).site).toMatchObject({ brandColor: null, welcome: null });
    expect(await read(b)).toMatchObject({ brandColor: null, welcome: null });
    // B's staff cannot reach A's row: RLS through withTenant.
    const seenByB = await withTenant(db, await orgOf(b), (tx) =>
      tx.selectFrom('org_branding').select('org_id').execute(),
    );
    expect(seenByB).toEqual([]);
  });

  it('get nulls from a site that set nothing, as before', async () => {
    const site = await signUpAndSignIn(app);
    expect((await entryConfig(site)).site).toMatchObject({
      logoUrl: null,
      brandColor: null,
      welcome: null,
    });
  });
});
