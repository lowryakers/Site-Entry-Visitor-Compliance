// "Visitor sign-in by Entrisa" under a site's visitor screens (decision 0055):
// on by default, switched off only by that site's owners and admins, audited,
// and never shown on a shared kiosk tablet.
import { randomUUID } from 'node:crypto';
import { Branding, EntryConfig, SignInResponse, VisitPass } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { first, validSignIn } from '../support/sign-in.ts';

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

const save = (site: SignedUp, showEntrisaLink: boolean, cookie = site.cookie) =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/branding',
    headers: { ...fromOurSite, cookie },
    payload: { showEntrisaLink },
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
const entryConfig = async (entryToken: string) =>
  EntryConfig.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/entry/${entryToken}`,
        remoteAddress: nextIp(),
      })
    ).json(),
  );

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  return rows[0]?.org_id ?? '';
}

/** Signs a visitor in through an entry token; returns the pass as given and its token. */
async function signInAt(entryToken: string) {
  const config = await entryConfig(entryToken);
  const res = await app.inject({
    method: 'POST',
    headers: fromOurSite,
    url: `/api/entry/${entryToken}/visits`,
    payload: validSignIn(first(config.visitorTypes), 'en'),
    remoteAddress: nextIp(),
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error('expected signed_in');
  return body;
}
const passAt = async (entryToken: string, passToken: string) =>
  VisitPass.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/entry/${entryToken}/passes/${passToken}`,
        remoteAddress: nextIp(),
      })
    ).json(),
  );

async function addKiosk(site: SignedUp): Promise<string> {
  const orgId = await orgOf(site);
  const token = 'kiosk_link_token_' + randomUUID().replace(/-/g, '').slice(0, 12);
  await withTenant(db, orgId, async (tx) => {
    const { location_id } = await tx
      .selectFrom('entry_points')
      .select('location_id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('entry_points')
      .values({
        org_id: orgId,
        location_id,
        kind: 'kiosk',
        label: 'Lobby tablet',
        token,
        token_hash: hashToken(token),
      })
      .execute();
  });
  return token;
}

describe('the setting', () => {
  it('is on for a new site, with no row stored for it', async () => {
    const site = await signUpAndSignIn(app);
    expect((await read(site)).showEntrisaLink).toBe(true);
    expect((await entryConfig(site.entryToken)).site.entrisaLink).toBe(true);
    const rows = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('org_branding').select('org_id').execute(),
    );
    expect(rows).toEqual([]);
  });

  it.each(['owner', 'admin'] as const)('is turned off and on again by an %s', async (role) => {
    const site = await signUpAndSignIn(app);
    const cookie = role === 'owner' ? site.cookie : await staffMemberOf(db, site, 'admin');
    const off = await save(site, false, cookie);
    expect(off.statusCode).toBe(200);
    expect(Branding.parse(off.json()).showEntrisaLink).toBe(false);
    expect((await entryConfig(site.entryToken)).site.entrisaLink).toBe(false);
    expect(Branding.parse((await save(site, true, cookie)).json()).showEntrisaLink).toBe(true);
    expect((await entryConfig(site.entryToken)).site.entrisaLink).toBe(true);
  });

  it('is not changed by the staff role: 403, and it stays on', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    expect((await save(site, false, staff)).statusCode).toBe(403);
    expect((await read(site)).showEntrisaLink).toBe(true);
  });

  it('belongs to one site: another site turning it off changes nothing here', async () => {
    const a = await signUpAndSignIn(app, 'Site A');
    const b = await signUpAndSignIn(app, 'Site B');
    await save(b, false);
    expect((await read(a)).showEntrisaLink).toBe(true);
    expect((await entryConfig(a.entryToken)).site.entrisaLink).toBe(true);
    // B's row is out of A's reach: RLS through withTenant.
    const seenByA = await withTenant(db, await orgOf(a), (tx) =>
      tx.selectFrom('org_branding').select('org_id').execute(),
    );
    expect(seenByA).toEqual([]);
  });

  it('leaves the color and welcome alone, and keeps no row once all is default', async () => {
    const site = await signUpAndSignIn(app);
    await app.inject({
      method: 'PUT',
      url: '/api/staff/branding',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { brandColor: '#1A73E8' },
    });
    await save(site, false);
    expect(await read(site)).toMatchObject({ brandColor: '#1A73E8', showEntrisaLink: false });
    await app.inject({
      method: 'PUT',
      url: '/api/staff/branding',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { brandColor: null },
    });
    // Off alone is kept...
    expect(await read(site)).toMatchObject({ brandColor: null, showEntrisaLink: false });
    await save(site, true);
    // ...and on again with nothing else set is every default: no row.
    const rows = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('org_branding').select('org_id').execute(),
    );
    expect(rows).toEqual([]);
  });

  it('writes each real change to the audit log, and nothing for the same value', async () => {
    const site = await signUpAndSignIn(app);
    await save(site, true); // already on
    await save(site, false);
    await save(site, false); // the same
    await save(site, true);
    const audit = await withTenant(db, await orgOf(site), (tx) =>
      tx
        .selectFrom('audit_log')
        .select(['action', 'data', 'actor_type'])
        .where('action', '=', 'entrisa_link.changed')
        .orderBy('occurred_at')
        .execute(),
    );
    expect(audit).toEqual([
      { action: 'entrisa_link.changed', actor_type: 'user', data: { from: true, to: false } },
      { action: 'entrisa_link.changed', actor_type: 'user', data: { from: false, to: true } },
    ]);
  });
});

describe('visitors', () => {
  it('see it on the pass, as given at sign-in and read later, until it is turned off', async () => {
    const site = await signUpAndSignIn(app);
    const signedIn = await signInAt(site.entryToken);
    expect(signedIn.pass.entrisaLink).toBe(true);
    expect((await passAt(site.entryToken, signedIn.passToken)).entrisaLink).toBe(true);
    await save(site, false);
    expect((await passAt(site.entryToken, signedIn.passToken)).entrisaLink).toBe(false);
  });

  it('never see it on a shared kiosk tablet, though the site has it on', async () => {
    const site = await signUpAndSignIn(app);
    const kiosk = await addKiosk(site);
    const config = await entryConfig(kiosk);
    expect(config.site).toMatchObject({ kiosk: true, entrisaLink: false });
    const signedIn = await signInAt(kiosk);
    expect(signedIn.pass.entrisaLink).toBe(false);
    expect((await passAt(kiosk, signedIn.passToken)).entrisaLink).toBe(false);
  });
});
