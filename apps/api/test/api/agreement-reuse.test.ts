// A returning visitor is not asked to re-sign an agreement they already signed
// (decision 0035), and only ever on the strength of their own phone: a token
// that phone was given, the email it belongs to, and a signature made with it.
import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  ErrorResponse,
  ReturningResponse,
  SignInResponse,
  SiteContent,
  VisitDetail,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { RETURNING_PER_ADDRESS, RETURNING_PER_PHONE } from '../../src/routes/entry.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase } from '../support/db.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { first, typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;

// The nightly purge works across every organization: this file has its own database.
isolatedDatabase('agreement_reuse');

beforeAll(async () => {
  db = runtimeDatabase();
  admin = await adminClient();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await admin.end();
  await closeOutbox();
});

// ── Helpers ─────────────────────────────────────────────────────────────────

const send = (method: 'GET' | 'POST' | 'PUT', url: string, payload?: object, cookie?: string) =>
  app.inject({
    method,
    url,
    headers: { ...fromOurSite, ...(cookie ? { cookie } : {}) },
    remoteAddress: nextIp(),
    ...(payload ? { payload } : {}),
  });

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
}

const contentOf = async (site: SignedUp) =>
  SiteContent.parse((await send('GET', '/api/staff/content', undefined, site.cookie)).json());

/** Sets one agreement's reuse rule through Setup, as an owner would. */
async function setRule(
  site: SignedUp,
  key: string,
  reuse: 'every_visit' | 'until_changed' | 'months',
  reuseMonths: number | null = null,
) {
  const agreement = (await contentOf(site)).agreements.find((a) => a.key === key);
  if (!agreement) throw new Error(`no agreement ${key}`);
  return send(
    'PUT',
    `/api/staff/agreements/${agreement.id}`,
    { requireSignature: agreement.requireSignature, retired: false, reuse, reuseMonths },
    site.cookie,
  );
}

const configOf = async (entryToken: string) =>
  EntryConfig.parse((await send('GET', `/api/entry/${entryToken}`)).json());

/** A driver signs only the site rules: one agreement to reuse or not. */
async function driverSignIn(
  entryToken: string,
  person: { email?: string; firstName?: string },
  options: { token?: string; sign?: boolean } = {},
) {
  const driver = typeByKey(await configOf(entryToken), 'driver');
  const body: SignInRequest = validSignIn(driver, 'en', {
    firstName: person.firstName ?? 'Ana',
    lastName: 'Ruiz',
    ...(person.email ? { email: person.email } : {}),
  });
  if (options.sign === false) body.signatures = [];
  if (options.token) body.returningToken = options.token;
  return send('POST', `/api/entry/${entryToken}/visits`, body);
}

const signedIn = (res: { statusCode: number; json: () => unknown }) => {
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error('not signed in');
  return body;
};
const code = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.code;

async function lookup(entryToken: string, token: string, email: string) {
  const driver = typeByKey(await configOf(entryToken), 'driver');
  const res = await send('POST', `/api/entry/${entryToken}/returning`, {
    token,
    email,
    visitorTypeId: driver.id,
  });
  expect(res.statusCode).toBe(200);
  return ReturningResponse.parse(res.json()).covered;
}

const email = () => `ana-${randomUUID().slice(0, 8)}@example.com`;

/** Moves every signature this person made back in time (test set-up only). */
async function ageSignatures(orgId: string, address: string, interval: string) {
  await admin.query('SET session_replication_role = replica');
  await admin.query(
    `UPDATE signatures s SET signed_at = now() - $3::interval
       FROM visits v JOIN people p ON p.id = v.person_id
      WHERE s.visit_id = v.id AND v.org_id = $1 AND lower(p.email) = lower($2)`,
    [orgId, address, interval],
  );
  await admin.query('SET session_replication_role = DEFAULT');
}

/** A kiosk tablet at the site, and its entry token. */
async function kioskOf(orgId: string): Promise<string> {
  const token = `kiosk_${randomUUID().replace(/-/g, '')}`;
  await withTenant(db, orgId, async (tx) => {
    const location = await tx.selectFrom('locations').select('id').executeTakeFirstOrThrow();
    await tx
      .insertInto('entry_points')
      .values({
        org_id: orgId,
        location_id: location.id,
        kind: 'kiosk',
        label: 'Lobby tablet',
        token,
        token_hash: hashToken(token),
      })
      .execute();
  });
  return token;
}

/** A site whose site rules cover returning drivers for 12 months, and a driver who signed once. */
async function returningDriver() {
  const site = await signUpAndSignIn(app);
  const orgId = await orgOf(site);
  expect((await setRule(site, 'site_rules', 'months', 12)).statusCode).toBe(200);
  const address = email();
  const firstVisit = signedIn(await driverSignIn(site.entryToken, { email: address }));
  expect(firstVisit.covered).toEqual([]);
  const token = firstVisit.returningToken;
  if (!token) throw new Error('no returning token');
  return { site, orgId, address, token };
}

// ── Reuse within the window ─────────────────────────────────────────────────

describe('a returning visitor on their own phone', () => {
  it.each([
    ['months', 12],
    ['until_changed', null],
  ] as const)(
    'is covered by the earlier signature (%s): no new signature, a coverage row pointing at the original',
    async (rule, months) => {
      const site = await signUpAndSignIn(app);
      const orgId = await orgOf(site);
      expect((await setRule(site, 'site_rules', rule, months)).statusCode).toBe(200);
      const address = email();
      const first1 = signedIn(await driverSignIn(site.entryToken, { email: address }));
      const token = first1.returningToken ?? '';
      expect(token).toMatch(/^[A-Za-z0-9_-]{16,64}$/);

      const driverType = typeByKey(await configOf(site.entryToken), 'driver');
      const rulesRevision = first(driverType.agreements).revisionId;
      expect(first(driverType.agreements).reusable).toBe(true);
      const covered = await lookup(site.entryToken, token, address);
      expect(covered.map((c) => c.revisionId)).toEqual([rulesRevision]);
      expect(first(covered).signedOn).toMatch(/^\d{4}-\d{2}-\d{2}$/);

      const second = signedIn(
        await driverSignIn(site.entryToken, { email: address }, { token, sign: false }),
      );
      expect(second.covered.map((c) => c.revisionId)).toEqual([rulesRevision]);
      // The same phone keeps its token: nothing new is issued.
      expect(second.returningToken).toBeUndefined();

      const rows = await withTenant(db, orgId, async (tx) => ({
        signatures: await tx
          .selectFrom('signatures as s')
          .innerJoin('visits as v', 'v.id', 's.visit_id')
          .select(['s.id', 's.visit_id'])
          .execute(),
        reuses: await tx.selectFrom('signature_reuses').selectAll().execute(),
        audit: await tx
          .selectFrom('audit_log')
          .select('data')
          .where('action', '=', 'visit.signed_in')
          .orderBy('occurred_at')
          .execute(),
      }));
      expect(rows.signatures).toHaveLength(1);
      expect(rows.reuses).toHaveLength(1);
      expect(first(rows.reuses)).toMatchObject({
        signature_id: first(rows.signatures).id,
        agreement_revision_id: rulesRevision,
        reuse_rule: rule,
        reuse_months: months,
      });
      expect(first(rows.reuses).visit_id).not.toBe(first(rows.signatures).visit_id);
      const lastAudit = rows.audit.at(-1)?.data as { covered: { signatureId: string }[] };
      expect(lastAudit.covered).toEqual([
        expect.objectContaining({
          revisionId: rulesRevision,
          signatureId: first(rows.signatures).id,
        }),
      ]);
    },
  );

  it('counts the window from the real signature, never from an earlier reuse', async () => {
    const { site, orgId, address, token } = await returningDriver();
    await ageSignatures(orgId, address, '11 months');
    signedIn(await driverSignIn(site.entryToken, { email: address }, { token, sign: false }));
    // Two months later the original is 13 months old: a reuse in between did not extend it.
    await ageSignatures(orgId, address, '13 months');
    const res = await driverSignIn(site.entryToken, { email: address }, { token, sign: false });
    expect(res.statusCode).toBe(409);
  });
});

describe('the window', () => {
  it('covers just inside N months and not just outside', async () => {
    const { site, orgId, address, token } = await returningDriver();
    await ageSignatures(orgId, address, '12 months - 1 day');
    expect(await lookup(site.entryToken, token, address)).toHaveLength(1);
    await ageSignatures(orgId, address, '12 months + 1 day');
    expect(await lookup(site.entryToken, token, address)).toEqual([]);
    const res = await driverSignIn(site.entryToken, { email: address }, { token, sign: false });
    expect(res.statusCode).toBe(409);
    expect(code(res)).toBe('agreement_changed');
  });

  it('stops "until the wording changes" after 24 months', async () => {
    const { site, orgId, address, token } = await returningDriver();
    expect((await setRule(site, 'site_rules', 'until_changed')).statusCode).toBe(200);
    await ageSignatures(orgId, address, '23 months');
    expect(await lookup(site.entryToken, token, address)).toHaveLength(1);
    await ageSignatures(orgId, address, '24 months + 1 day');
    expect(await lookup(site.entryToken, token, address)).toEqual([]);
  });

  it('follows the rule as it is now: tightening ends reuse at once, loosening lets old signatures count', async () => {
    const { site, orgId, address, token } = await returningDriver();
    await ageSignatures(orgId, address, '6 months');
    expect((await setRule(site, 'site_rules', 'months', 3)).statusCode).toBe(200);
    expect(await lookup(site.entryToken, token, address)).toEqual([]);
    expect((await setRule(site, 'site_rules', 'months', 9)).statusCode).toBe(200);
    expect(await lookup(site.entryToken, token, address)).toHaveLength(1);
    expect((await setRule(site, 'site_rules', 'every_visit')).statusCode).toBe(200);
    expect(await lookup(site.entryToken, token, address)).toEqual([]);
  });
});

describe('new wording', () => {
  it('asks again, and leaves earlier coverage as it was', async () => {
    const { site, orgId, address, token } = await returningDriver();
    signedIn(await driverSignIn(site.entryToken, { email: address }, { token, sign: false }));
    const before = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('signature_reuses').selectAll().execute(),
    );
    const rules = (await contentOf(site)).agreements.find((a) => a.key === 'site_rules');
    if (!rules) throw new Error('no site rules');
    const revised = await send(
      'POST',
      `/api/staff/agreements/${rules.id}/revisions`,
      { title: rules.title, body: { ...rules.body, en: `${rules.body.en}\n\nNew rule.` } },
      site.cookie,
    );
    expect(revised.statusCode).toBe(200);
    expect(await lookup(site.entryToken, token, address)).toEqual([]);
    const res = await driverSignIn(site.entryToken, { email: address }, { token, sign: false });
    expect(res.statusCode).toBe(409);
    signedIn(await driverSignIn(site.entryToken, { email: address }, { token }));
    const after = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('signature_reuses').selectAll().execute(),
    );
    expect(after).toEqual(before);
  });
});

// ── Who can be covered ──────────────────────────────────────────────────────

describe('identity: a phone vouches only for what it signed itself', () => {
  it('a correct email without a token is not enough', async () => {
    const { site, address } = await returningDriver();
    const res = await driverSignIn(site.entryToken, { email: address }, { sign: false });
    expect(res.statusCode).toBe(409);
  });

  it("someone else's email with my token, or my token with no email, covers nothing", async () => {
    const { site, token } = await returningDriver();
    const victim = email();
    signedIn(await driverSignIn(site.entryToken, { email: victim, firstName: 'Vic' }));
    expect(await lookup(site.entryToken, token, victim)).toEqual([]);
    const asVictim = await driverSignIn(
      site.entryToken,
      { email: victim, firstName: 'Vic' },
      { token, sign: false },
    );
    expect(asVictim.statusCode).toBe(409);
    const noEmail = await driverSignIn(site.entryToken, {}, { token, sign: false });
    expect(noEmail.statusCode).toBe(409);
    expect(await lookup(site.entryToken, token, '')).toEqual([]);
  });

  it("a victim's email on a new phone, or a made-up token, reveals and covers nothing", async () => {
    const { site, address } = await returningDriver();
    const madeUp = 'x'.repeat(43);
    expect(await lookup(site.entryToken, madeUp, address)).toEqual([]);
    expect(await lookup(site.entryToken, madeUp, 'nobody@example.com')).toEqual([]);
    const res = await driverSignIn(
      site.entryToken,
      { email: address },
      { token: madeUp, sign: false },
    );
    expect(res.statusCode).toBe(409);
  });

  it("a token from another site's phone is worthless here", async () => {
    const one = await returningDriver();
    const other = await signUpAndSignIn(app);
    expect((await setRule(other, 'site_rules', 'months', 12)).statusCode).toBe(200);
    signedIn(await driverSignIn(other.entryToken, { email: one.address }));
    expect(await lookup(other.entryToken, one.token, one.address)).toEqual([]);
    const res = await driverSignIn(
      other.entryToken,
      { email: one.address },
      { token: one.token, sign: false },
    );
    expect(res.statusCode).toBe(409);
  });

  it('a signature made on another phone does not cover this one, even for the same person', async () => {
    const { site, address } = await returningDriver();
    // The same person on a second phone (no token): signs, and is given a new token.
    const secondPhone = signedIn(await driverSignIn(site.entryToken, { email: address }));
    const newToken = secondPhone.returningToken ?? '';
    expect(newToken).not.toBe('');
    // That new token's own signature covers the second phone: the first phone's does not count for it.
    expect(await lookup(site.entryToken, newToken, address)).toHaveLength(1);
  });
});

describe('rule d: only signatures made with this very token count', () => {
  it("the same person's second phone is not covered by what the first phone signed", async () => {
    const site = await signUpAndSignIn(app);
    const address = email();
    const rules = (await contentOf(site)).agreements.find((a) => a.key === 'site_rules');
    if (!rules) throw new Error('no site rules');
    const settings = (requireSignature: boolean, reuse: string, reuseMonths: number | null) =>
      send(
        'PUT',
        `/api/staff/agreements/${rules.id}`,
        { requireSignature, retired: false, reuse, reuseMonths },
        site.cookie,
      );
    // Phone B signs in while the rules need no signature: it gets a token, and signs nothing.
    expect((await settings(false, 'every_visit', null)).statusCode).toBe(200);
    const phoneB = signedIn(
      await driverSignIn(site.entryToken, { email: address }, { sign: false }),
    );
    const tokenB = phoneB.returningToken ?? '';
    expect(tokenB).not.toBe('');
    // Then signing is required and reusable; phone A signs.
    expect((await settings(true, 'months', 12)).statusCode).toBe(200);
    const phoneA = signedIn(await driverSignIn(site.entryToken, { email: address }));
    expect(await lookup(site.entryToken, phoneA.returningToken ?? '', address)).toHaveLength(1);
    // Phone B, the same person, is not covered by phone A's signature.
    expect(await lookup(site.entryToken, tokenB, address)).toEqual([]);
    const res = await driverSignIn(
      site.entryToken,
      { email: address },
      { token: tokenB, sign: false },
    );
    expect(res.statusCode).toBe(409);
  });
});

describe('a kiosk', () => {
  it('is never given a token, and a phone token sent to it never reuses', async () => {
    const { site, orgId, address, token } = await returningDriver();
    const kiosk = await kioskOf(orgId);
    const atKiosk = signedIn(await driverSignIn(kiosk, { email: email() }));
    expect(atKiosk.returningToken).toBeUndefined();
    expect(await lookup(kiosk, token, address)).toEqual([]);
    const res = await driverSignIn(kiosk, { email: address }, { token, sign: false });
    expect(res.statusCode).toBe(409);
    // And the config says the agreement can be reused, but the kiosk itself never does.
    expect(first(typeByKey(await configOf(kiosk), 'driver').agreements).reusable).toBe(true);
    expect(await lookup(site.entryToken, token, address)).toHaveLength(1);
  });
});

describe('the default', () => {
  it('"every visit" asks every time, as before', async () => {
    const site = await signUpAndSignIn(app);
    const address = email();
    const firstVisit = signedIn(await driverSignIn(site.entryToken, { email: address }));
    const token = firstVisit.returningToken ?? '';
    expect(first(typeByKey(await configOf(site.entryToken), 'driver').agreements).reusable).toBe(
      false,
    );
    expect(await lookup(site.entryToken, token, address)).toEqual([]);
    const res = await driverSignIn(site.entryToken, { email: address }, { token, sign: false });
    expect(res.statusCode).toBe(400);
    expect(ErrorResponse.parse(res.json()).error.message).toMatch(/^Please sign/);
  });

  it('an agreement that needs no signature cannot be set to reuse', async () => {
    const site = await signUpAndSignIn(app);
    const rules = (await contentOf(site)).agreements.find((a) => a.key === 'site_rules');
    if (!rules) throw new Error('no site rules');
    const res = await send(
      'PUT',
      `/api/staff/agreements/${rules.id}`,
      { requireSignature: false, retired: false, reuse: 'months', reuseMonths: 12 },
      site.cookie,
    );
    expect(res.statusCode).toBe(400);
  });
});

// ── The setting and the record ──────────────────────────────────────────────

describe('changing the rule', () => {
  it('is audited with the old and new rule, and publishes no revision', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const before = (await contentOf(site)).agreements.find((a) => a.key === 'site_rules');
    expect((await setRule(site, 'site_rules', 'months', 6)).statusCode).toBe(200);
    const after = (await contentOf(site)).agreements.find((a) => a.key === 'site_rules');
    expect(after).toMatchObject({ reuse: 'months', reuseMonths: 6, revision: before?.revision });
    const audit = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('audit_log')
        .select('data')
        .where('action', '=', 'agreement.settings_changed')
        .executeTakeFirstOrThrow(),
    );
    expect(audit.data).toMatchObject({
      before: { reuse: 'every_visit', reuseMonths: null },
      after: { reuse: 'months', reuseMonths: 6 },
    });
  });
});

const siteDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

async function pdfText(data: Buffer): Promise<string> {
  const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
  }
  return pages.join('\n').replace(/\s+/g, ' ');
}

describe('the record of a covered visit', () => {
  it('shows the original signature in the visit, the spreadsheet and the audit packet', async () => {
    const { site, orgId, address, token } = await returningDriver();
    // The original signing is 40 days ago, outside the packet's range.
    await ageSignatures(orgId, address, '40 days');
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE visits v SET signed_in_at = now() - interval '40 days',
              signed_out_at = now() - interval '40 days' + interval '1 hour', signed_out_method = 'self'
         FROM people p WHERE p.id = v.person_id AND v.org_id = $1 AND lower(p.email) = lower($2)`,
      [orgId, address],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    signedIn(await driverSignIn(site.entryToken, { email: address }, { token, sign: false }));

    const original = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('signatures')
        .select(['id', 'visit_id', 'content_sha256'])
        .executeTakeFirstOrThrow(),
    );
    const visits = (await send('GET', '/api/staff/visits', undefined, site.cookie)).json<
      { id: string }[]
    >();
    const today = first(visits.filter((v) => v.id !== original.visit_id));
    const detail = VisitDetail.parse(
      (await send('GET', `/api/staff/visits/${today.id}`, undefined, site.cookie)).json(),
    );
    expect(detail.signatures).toEqual([]);
    expect(detail.covered).toEqual([
      expect.objectContaining({
        revision: 1,
        contentSha256: original.content_sha256,
        signedInVisitId: original.visit_id,
      }),
    ]);

    const range = { from: siteDay(-1), to: siteDay(1) };
    const csv = await send(
      'GET',
      `/api/staff/exports/visits.csv?${new URLSearchParams(range).toString()}`,
      undefined,
      site.cookie,
    );
    expect(csv.statusCode).toBe(200);
    const signedOn = siteDay(-40);
    expect(csv.body).toContain(
      `Covered by signature on ${signedOn}, Signed in visit record ${original.visit_id}`,
    );
    expect(csv.body.split('\r\n')[0]).toMatch(/Agreements covered by an earlier signature$/);

    const pdf = await send(
      'GET',
      `/api/staff/exports/visits.pdf?${new URLSearchParams(range).toString()}`,
      undefined,
      site.cookie,
    );
    expect(pdf.statusCode).toBe(200);
    const text = await pdfText(pdf.rawPayload);
    expect(text).toContain('Covered by an earlier signature');
    expect(text).toContain(`Covered by signature on ${signedOn}`);
    expect(text).toContain(`Signed in visit record ${original.visit_id}`);
    // The wording it was covered by is in the packet, though signed outside the range.
    expect(text.split(original.content_sha256).length - 1).toBe(2);
  });
});

// ── Retention ───────────────────────────────────────────────────────────────

const purge = async () =>
  (await sql<{ n: number }>`SELECT app.purge_expired_records() AS n`.execute(db)).rows[0]?.n ?? 0;

/** Ages one person's visits, signatures and tokens (test set-up only). */
async function ageEverything(orgId: string, address: string, interval: string) {
  await admin.query('SET session_replication_role = replica');
  await admin.query(
    `UPDATE visits v SET signed_in_at = now() - $3::interval,
            signed_out_at = now() - $3::interval + interval '1 hour',
            signed_out_method = COALESCE(v.signed_out_method, 'self')
       FROM people p WHERE p.id = v.person_id AND v.org_id = $1 AND lower(p.email) = lower($2)`,
    [orgId, address, interval],
  );
  await admin.query(
    `UPDATE returning_tokens t SET created_at = now() - $3::interval
       FROM people p WHERE p.id = t.person_id AND t.org_id = $1 AND lower(p.email) = lower($2)`,
    [orgId, address, interval],
  );
  await admin.query('SET session_replication_role = DEFAULT');
}

describe('retention', () => {
  it('keeps a signing visit while a kept visit relies on it, then removes all of it', async () => {
    const { site, orgId, address, token } = await returningDriver();
    expect(
      (
        await send(
          'PUT',
          '/api/staff/settings',
          { expiredDocuments: 'warn', retentionYears: 1 },
          site.cookie,
        )
      ).statusCode,
    ).toBe(200);
    // The first visit is 13 months old, past the one-year period; its
    // signature, under a 24-month rule, still covers today's visit.
    expect((await setRule(site, 'site_rules', 'until_changed')).statusCode).toBe(200);
    await ageEverything(orgId, address, '13 months');
    await ageSignatures(orgId, address, '13 months');
    signedIn(await driverSignIn(site.entryToken, { email: address }, { token, sign: false }));
    // Close today's visit, so only its age keeps it.
    await admin.query(
      `UPDATE visits SET signed_out_at = now(), signed_out_method = 'self'
        WHERE org_id = $1 AND signed_out_at IS NULL`,
      [orgId],
    );
    await purge();
    const count = (table: string) =>
      admin
        .query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE org_id = $1`, [orgId])
        .then((r) => r.rows[0]?.n ?? 0);
    expect(await count('visits')).toBe(2);
    expect(await count('signatures')).toBe(1);
    expect(await count('signature_reuses')).toBe(1);
    expect(await count('returning_tokens')).toBe(1);

    // Once the relying visit is past the period too, everything goes.
    await ageEverything(orgId, address, '13 months');
    await purge();
    expect(await count('signature_reuses')).toBe(0);
    expect(await count('signatures')).toBe(0);
    expect(await count('visits')).toBe(0);
    expect(await count('returning_tokens')).toBe(0);
    expect(await count('people')).toBe(0);
  });
});

describe('retention of a chain of reliance', () => {
  /** Moves everything this person has back by an interval (test set-up only). */
  async function shift(orgId: string, address: string, interval: string) {
    await admin.query('SET session_replication_role = replica');
    const params = [orgId, address, interval];
    await admin.query(
      `UPDATE signatures s SET signed_at = s.signed_at - $3::interval
         FROM visits v JOIN people p ON p.id = v.person_id
        WHERE s.visit_id = v.id AND v.org_id = $1 AND lower(p.email) = lower($2)`,
      params,
    );
    await admin.query(
      `UPDATE visits v SET signed_in_at = v.signed_in_at - $3::interval,
              signed_out_at = COALESCE(v.signed_out_at, v.signed_in_at + interval '1 hour') - $3::interval,
              signed_out_method = COALESCE(v.signed_out_method, 'self')
         FROM people p WHERE p.id = v.person_id AND v.org_id = $1 AND lower(p.email) = lower($2)`,
      params,
    );
    await admin.query(
      `UPDATE returning_tokens t SET created_at = t.created_at - $3::interval
         FROM people p WHERE p.id = t.person_id AND t.org_id = $1 AND lower(p.email) = lower($2)`,
      params,
    );
    await admin.query('SET session_replication_role = DEFAULT');
  }

  it('keeps Z and A while B relies on A, which relies on Z; then removes all three in one run', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    expect(
      (
        await send(
          'PUT',
          '/api/staff/settings',
          { expiredDocuments: 'warn', retentionYears: 1 },
          site.cookie,
        )
      ).statusCode,
    ).toBe(200);
    // Confidentiality covers 24 months; the site rules only 2.
    expect((await setRule(site, 'confidentiality', 'months', 24)).statusCode).toBe(200);
    expect((await setRule(site, 'site_rules', 'months', 2)).statusCode).toBe(200);
    const guest = typeByKey(await configOf(site.entryToken), 'guest');
    const address = email();
    const person = { firstName: 'Ana', lastName: 'Ruiz', email: address };

    // Z signs both.
    const z = signedIn(
      await send('POST', `/api/entry/${site.entryToken}/visits`, validSignIn(guest, 'en', person)),
    );
    const token = z.returningToken ?? '';
    await shift(orgId, address, '150 days');

    // A, 150 days later: covered for confidentiality by Z, signs the site rules again.
    const rulesOnly = validSignIn(guest, 'en', person);
    const rules = guest.agreements.find((a) => a.key === 'site_rules');
    rulesOnly.signatures = rulesOnly.signatures.filter((s) => s.revisionId === rules?.revisionId);
    rulesOnly.returningToken = token;
    const a = signedIn(await send('POST', `/api/entry/${site.entryToken}/visits`, rulesOnly));
    expect(a.covered).toHaveLength(1);
    await shift(orgId, address, '30 days');

    // B, 30 days later, as a driver: covered for the site rules by A, signs nothing.
    const b = signedIn(
      await driverSignIn(site.entryToken, { email: address }, { token, sign: false }),
    );
    expect(b.covered).toHaveLength(1);
    // Now Z is 520 days old, A 370, B 340: Z and A are past a one-year period, B is not.
    await shift(orgId, address, '340 days');

    const count = (table: string) =>
      admin
        .query<{ n: number }>(`SELECT count(*)::int AS n FROM ${table} WHERE org_id = $1`, [orgId])
        .then((r) => r.rows[0]?.n ?? 0);
    await purge();
    expect(await count('visits')).toBe(3);
    expect(await count('signatures')).toBe(3);
    expect(await count('signature_reuses')).toBe(2);
    expect(await count('returning_tokens')).toBe(1);

    // B passes the period too: all three go, in one run, leaving nothing.
    await shift(orgId, address, '30 days');
    await purge();
    for (const table of ['signature_reuses', 'signatures', 'visits', 'returning_tokens', 'people'])
      expect(await count(table), table).toBe(0);
  });
});

// ── One site's Wi-Fi at shift change ────────────────────────────────────────

describe('the returning check from one address (a crew on one Wi-Fi)', () => {
  const ask = (
    entryToken: string,
    address: string,
    body: { token: string; email: string; visitorTypeId: string },
  ) =>
    app.inject({
      method: 'POST',
      url: `/api/entry/${entryToken}/returning`,
      headers: fromOurSite,
      remoteAddress: address,
      payload: body,
    });
  const phoneToken = () => randomUUID().replace(/-/g, '');

  it('15 returning drivers check at once from one address: every one is covered', async () => {
    const site = await signUpAndSignIn(app);
    expect((await setRule(site, 'site_rules', 'months', 12)).statusCode).toBe(200);
    const driver = typeByKey(await configOf(site.entryToken), 'driver');
    const crew = [];
    for (let i = 0; i < 15; i++) {
      const address = email();
      const visit = signedIn(await driverSignIn(site.entryToken, { email: address }));
      crew.push({ email: address, token: visit.returningToken ?? '' });
    }
    const answers = await Promise.all(
      crew.map((p) => ask(site.entryToken, '198.51.100.15', { ...p, visitorTypeId: driver.id })),
    );
    expect(answers.map((a) => a.statusCode)).toEqual(crew.map(() => 200));
    for (const a of answers) expect(ReturningResponse.parse(a.json()).covered).toHaveLength(1);
  });

  it('a crew of 60 phones from one address is answered (the old ceiling was 30 a minute)', async () => {
    const site = await signUpAndSignIn(app);
    const driver = typeByKey(await configOf(site.entryToken), 'driver');
    const answers = await Promise.all(
      Array.from({ length: 60 }, () =>
        ask(site.entryToken, '198.51.100.60', {
          token: phoneToken(),
          email: email(),
          visitorTypeId: driver.id,
        }),
      ),
    );
    expect(answers.filter((a) => a.statusCode !== 200)).toEqual([]);
  });

  it('one phone asking too often waits, told how long; the phones around it do not', async () => {
    const site = await signUpAndSignIn(app);
    const driver = typeByKey(await configOf(site.entryToken), 'driver');
    const body = { token: phoneToken(), email: email(), visitorTypeId: driver.id };
    for (let i = 0; i < RETURNING_PER_PHONE; i++)
      expect((await ask(site.entryToken, '198.51.100.10', body)).statusCode).toBe(200);
    const limited = await ask(site.entryToken, '198.51.100.10', body);
    expect(limited.statusCode).toBe(429);
    expect(code(limited)).toBe('rate_limited');
    expect(Number(limited.headers['retry-after'])).toBeGreaterThan(0);
    const neighbour = { ...body, token: phoneToken() };
    expect((await ask(site.entryToken, '198.51.100.10', neighbour)).statusCode).toBe(200);
  });

  it('the ceiling per address still holds against tokens tried in bulk', async () => {
    const site = await signUpAndSignIn(app);
    const driver = typeByKey(await configOf(site.entryToken), 'driver');
    const tryOne = () =>
      ask(site.entryToken, '198.51.100.99', {
        token: phoneToken(),
        email: email(),
        visitorTypeId: driver.id,
      });
    const allowed = await Promise.all(Array.from({ length: RETURNING_PER_ADDRESS }, tryOne));
    expect(allowed.filter((a) => a.statusCode !== 200)).toEqual([]);
    const over = await tryOne();
    expect(over.statusCode).toBe(429);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
  });
});
