// What a visitor is told when the check-in page cannot load or send (decision
// 0072): the site's sentence and phone, saved under Setup -> Site look, sent
// with every entry config, audited without the words or the number; and the
// site's own paper sign-in sheet.
import { Branding, EntryConfig, ErrorResponse } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { translator } from '../../src/exports/labels.ts';
import { PAPER_COLUMNS } from '../../src/exports/paper-sheet.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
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

const save = (site: SignedUp, payload: object, cookie = site.cookie) =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/branding',
    headers: { ...fromOurSite, cookie },
    payload,
  });
const entryConfig = async (site: SignedUp) =>
  EntryConfig.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/entry/${site.entryToken}`,
        remoteAddress: nextIp(),
      })
    ).json(),
  );
const messageOf = (res: { json: () => unknown }) => ErrorResponse.parse(res.json()).error.message;

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  return rows[0]?.org_id ?? '';
}

describe('the sentence and phone', () => {
  it('start empty: the page shows its default sentence and no Call button', async () => {
    const site = await signUpAndSignIn(app);
    expect((await entryConfig(site)).site.fallback).toEqual({ sentence: null, phone: null });
  });

  it('are saved trimmed, in both languages, and sent with the entry config', async () => {
    const site = await signUpAndSignIn(app);
    const res = await save(site, {
      fallback: { en: '  Sign the clipboard   at gate 2. ', es: ' Firme la hoja en la puerta 2. ' },
      fallbackPhone: ' (555) 010-0199 ',
    });
    expect(res.statusCode).toBe(200);
    const saved = Branding.parse(res.json());
    expect(saved.fallback).toEqual({
      en: 'Sign the clipboard at gate 2.',
      es: 'Firme la hoja en la puerta 2.',
    });
    expect(saved.fallbackPhone).toBe('(555) 010-0199');
    expect((await entryConfig(site)).site.fallback).toEqual({
      sentence: saved.fallback,
      phone: '(555) 010-0199',
    });
  });

  it.each([
    [
      { fallback: { en: 'See https://example.com/x' } },
      'The sentence is plain text: no links or HTML.',
    ],
    [{ fallback: { en: '<b>Hi</b>' } }, 'The sentence is plain text: no links or HTML.'],
    [{ fallback: { en: 'One\nTwo' } }, 'Keep the sentence on one line.'],
    [{ fallback: { en: '', es: 'Hola' } }, 'Write the sentence in English first.'],
    [{ fallback: { en: 'x'.repeat(201) } }, 'Keep the sentence to 200 characters.'],
    [{ fallbackPhone: 'call us' }, 'Enter a phone number, like 555-555-0100.'],
    [{ fallbackPhone: '12345' }, 'Enter a phone number, like 555-555-0100.'],
  ])('refuses %j', async (payload, message) => {
    const site = await signUpAndSignIn(app);
    const res = await save(site, payload);
    expect(res.statusCode).toBe(400);
    expect(messageOf(res)).toBe(message);
  });

  it('are for owners and admins: the staff role gets 403', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    expect((await save(site, { fallbackPhone: '555-010-0199' }, staff)).statusCode).toBe(403);
  });

  it('are audited by language and by "set", never the words or the number', async () => {
    const site = await signUpAndSignIn(app);
    await save(site, { fallback: { en: 'Use the paper sheet.' }, fallbackPhone: '555-010-0199' });
    await save(site, { fallback: { en: 'Use the paper sheet.', es: 'Use la hoja.' } });
    await save(site, { fallback: null, fallbackPhone: null });
    const logged = await withTenant(db, await orgOf(site), (tx) =>
      tx
        .selectFrom('audit_log')
        .select(['action', 'data', 'occurred_at'])
        .where('action', 'like', 'fallback%')
        .execute(),
    );
    // One save's rows share its transaction's time; within it, by action in
    // code-point order (the database's collation differs between machines).
    const rows = logged
      .sort(
        (a, b) =>
          a.occurred_at.getTime() - b.occurred_at.getTime() ||
          (a.action < b.action ? -1 : a.action > b.action ? 1 : 0),
      )
      .map(({ action, data }) => ({ action, data }));
    expect(rows).toEqual([
      { action: 'fallback.changed', data: { languages: ['en'] } },
      { action: 'fallback_phone.changed', data: {} },
      { action: 'fallback.changed', data: { languages: ['en', 'es'] } },
      { action: 'fallback.reset', data: {} },
      { action: 'fallback_phone.reset', data: {} },
    ]);
    expect(JSON.stringify(rows)).not.toMatch(/paper|hoja|555/);
  });

  it('leave no row once everything is back at its default', async () => {
    const site = await signUpAndSignIn(app);
    await save(site, { fallbackPhone: '555-010-0199' });
    const orgId = await orgOf(site);
    const rows = () =>
      withTenant(db, orgId, (tx) => tx.selectFrom('org_branding').select('org_id').execute());
    expect(await rows()).toHaveLength(1);
    await save(site, { fallbackPhone: '' });
    expect(await rows()).toHaveLength(0);
  });
});

async function pdfText(data: Uint8Array): Promise<string> {
  const pdf = await getDocument({ data, useSystemFonts: false }).promise;
  const words: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    words.push(...content.items.map((i) => ('str' in i ? i.str : '')));
  }
  return words.join(' ').replace(/\s+/g, ' ');
}

describe('the paper sheet', () => {
  const sheet = (cookie?: string) =>
    app.inject({
      method: 'GET',
      url: '/api/staff/paper-sheet.pdf',
      headers: cookie ? { cookie } : {},
    });

  it('is one page with the site name and every column in English and Spanish, in order', async () => {
    const site = await signUpAndSignIn(app);
    const res = await sheet(site.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    const data = new Uint8Array(res.rawPayload);
    expect((await getDocument({ data: data.slice() }).promise).numPages).toBe(1);
    const text = await pdfText(data);
    const orgName = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow(),
    );
    expect(text).toContain(orgName.name);
    let from = 0;
    for (const [heading] of PAPER_COLUMNS) {
      const en = text.indexOf(heading.en, from);
      expect(en, heading.en).toBeGreaterThanOrEqual(0);
      const es = text.indexOf(heading.es, en);
      expect(es, heading.es).toBeGreaterThanOrEqual(0);
      from = es;
    }
  });

  it('has the audit packet’s words and never a screening column (decision 0021)', () => {
    const packet = new Set(
      (['en', 'es'] as const).flatMap((l) => {
        const t = translator(l);
        return (
          ['signedIn', 'company', 'visitorType', 'host', 'contact', 'signedOut'] as const
        ).map((k) => t(k));
      }),
    );
    const headings = PAPER_COLUMNS.flatMap(([h]) => [h.en, h.es]);
    for (const word of packet) expect(headings).toContain(word);
    for (const l of ['en', 'es'] as const) {
      const t = translator(l);
      for (const k of ['answers', 'screeningPassed'] as const) expect(headings).not.toContain(t(k));
    }
  });

  it('is for signed-in members of the site', async () => {
    expect((await sheet()).statusCode).toBe(401);
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    expect((await sheet(staff)).statusCode).toBe(200);
  });
});
