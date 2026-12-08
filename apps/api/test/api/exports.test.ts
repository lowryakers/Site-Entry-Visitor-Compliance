import { SignInResponse, VisitSummaries, type EntryConfig } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { csvCell } from '../../src/exports/csv.ts';
import { wordingHash } from '../../src/exports/records.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { first, typeByKey, validSignIn } from '../support/sign-in.ts';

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

/** Today at the test site (sign-up puts it in Denver). */
const siteDay = (offsetDays = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offsetDays * 86_400_000),
  );

async function visitorSignsIn(
  site: SignedUp,
  person: { firstName: string; lastName: string; company?: string },
  language: 'en' | 'es' = 'es',
) {
  const config = (
    await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })
  ).json<EntryConfig>();
  const request = validSignIn(typeByKey(config, 'contractor'), language, person);
  first(request.signatures).drawing = 'M10 20 L300 150 L580 120';
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  if (res.statusCode !== 200) throw new Error(res.body);
  if (SignInResponse.parse(res.json()).outcome !== 'signed_in') throw new Error('not signed in');
}

const exportOf = (
  site: { cookie: string },
  format: 'csv' | 'pdf',
  query: Record<string, string> = { from: siteDay(-1), to: siteDay(1) },
) =>
  app.inject({
    method: 'GET',
    url: `/api/staff/exports/visits.${format}?${new URLSearchParams(query).toString()}`,
    headers: { cookie: site.cookie },
  });

async function pdfPages(data: Buffer): Promise<string[]> {
  const pdf = await getDocument({ data: new Uint8Array(data), useSystemFonts: false }).promise;
  const pages: string[] = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    const content = await (await pdf.getPage(n)).getTextContent();
    pages.push(content.items.map((i) => ('str' in i ? i.str : '')).join(' '));
  }
  return pages;
}

const pdfText = async (data: Buffer) => (await pdfPages(data)).join('\n').replace(/\s+/g, ' ');

describe('the visit log as a spreadsheet', () => {
  it('has one row per visit in range, for this site only, readable by Excel', async () => {
    const a = await signUpAndSignIn(app, 'Export A');
    const b = await signUpAndSignIn(app, 'Export B');
    await visitorSignsIn(a, { firstName: 'Ana', lastName: 'Núñez', company: 'Ruiz HVAC' });
    await visitorSignsIn(b, { firstName: 'Other', lastName: 'Site' });

    const res = await exportOf(a, 'csv');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('text/csv; charset=utf-8');
    expect(res.headers['content-disposition']).toMatch(/^attachment; filename="visits-.+\.csv"$/);
    expect(res.body.startsWith('﻿')).toBe(true);
    const lines = res.body.slice(1).trimEnd().split('\r\n');
    expect(lines[0]).toMatch(/^Signed in,Signed out,How the visit ended,Time zone,First name/);
    expect(lines).toHaveLength(2);
    expect(lines[1]).toContain('Ana,Núñez,Ruiz HVAC');
    expect(lines[1]).toContain('America/Denver');
    expect(lines[1]).toContain('Still on site');
    expect(lines[1]).toContain('Certificate of insurance: not given');
    expect(res.body).not.toContain('Other');
  });

  it('leaves out visits outside the dates asked for', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site, { firstName: 'Today', lastName: 'Only' });
    const res = await exportOf(site, 'csv', { from: siteDay(-30), to: siteDay(-1) });
    expect(res.body.slice(1).trimEnd().split('\r\n')).toHaveLength(1);
  });

  it('never lets a visitor’s typed value run as a spreadsheet formula', async () => {
    expect(csvCell('=HYPERLINK("http://evil","x")')).toBe('"\'=HYPERLINK(""http://evil"",""x"")"');
    expect(csvCell('+1 555')).toBe("'+1 555");
    expect(csvCell('-2')).toBe("'-2");
    expect(csvCell('@SUM(A1)')).toBe("'@SUM(A1)");
    expect(csvCell('Ana, Jr.')).toBe('"Ana, Jr."');
    expect(csvCell(null)).toBe('');

    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site, { firstName: '=cmd', lastName: 'Ruiz', company: '@evil' });
    const res = await exportOf(site, 'csv');
    expect(res.body).toContain("'=cmd,Ruiz,'@evil");
  });

  it('is written in the language asked for', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site, { firstName: 'Ana', lastName: 'Ruiz' });
    const res = await exportOf(site, 'csv', { from: siteDay(-1), to: siteDay(1), language: 'es' });
    expect(res.body).toContain('Entrada,Salida,Cómo terminó la visita');
    expect(res.body).toContain('Todavía en el sitio');
  });
});

describe('the audit packet', () => {
  it('carries Entrisa’s small mark and name in every page’s footer, beside the site’s own line', async () => {
    const site = await signUpAndSignIn(app, 'Footer Foods');
    await visitorSignsIn(site, { firstName: 'Ana', lastName: 'Núñez', company: 'Ruiz HVAC' });
    const pages = await pdfPages((await exportOf(site, 'pdf')).rawPayload);
    expect(pages.length).toBeGreaterThan(1);
    for (const [i, page] of pages.entries()) {
      expect(page).toContain('Entrisa');
      expect(page).toContain(`Footer Foods`);
      expect(page).toMatch(new RegExp(`${String(i + 1)}\\D+${String(pages.length)}`));
    }
  });

  it('holds each visit, its signature, and the exact wording signed with its fingerprint', async () => {
    const site = await signUpAndSignIn(app, 'Packet Foods');
    await visitorSignsIn(site, { firstName: 'Ana', lastName: 'Núñez', company: 'Ruiz HVAC' });

    const res = await exportOf(site, 'pdf');
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toBe('application/pdf');
    expect(res.rawPayload.subarray(0, 5).toString()).toBe('%PDF-');
    const text = await pdfText(res.rawPayload);

    const visits = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/visits',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    const detail = (
      await app.inject({
        method: 'GET',
        url: `/api/staff/visits/${first(visits).id}`,
        headers: { cookie: site.cookie },
      })
    ).json<{ signatures: { contentSha256: string }[] }>();
    const hash = first(detail.signatures).contentSha256;

    expect(text).toContain('Packet Foods');
    expect(text).toContain('Ana Núñez');
    expect(text).toContain('Ruiz HVAC');
    expect(text).toContain('1 visits · 1 signatures');
    // The fingerprint appears with the signature and again with the wording.
    expect(text.split(hash).length - 1).toBe(2);
    // The Spanish wording the visitor signed is reproduced in full.
    // The revision this visitor signed: the one whose Spanish wording has that fingerprint.
    const wording = await withTenant(db, await orgOf(site), (tx) =>
      tx
        .selectFrom('agreement_revisions')
        .select(['title', 'body'])
        .where(sql<boolean>`app.revision_content_hash(title, body, 'es') = ${hash}`)
        .executeTakeFirstOrThrow(),
    );
    const es = wording.body as { es: string };
    expect(text).toContain(es.es.replace(/\s+/g, ' ').slice(0, 60));
    expect(text).toMatch(/Page 1 of \d+/);
  });

  it('still produces a packet when there were no visits', async () => {
    const site = await signUpAndSignIn(app);
    const res = await exportOf(site, 'pdf', { from: siteDay(-30), to: siteDay(-20) });
    expect(res.statusCode).toBe(200);
    expect(await pdfText(res.rawPayload)).toContain('No visits in this period.');
  });

  it('prints its headings in Spanish when asked', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site, { firstName: 'Ana', lastName: 'Ruiz' });
    const res = await exportOf(site, 'pdf', { from: siteDay(-1), to: siteDay(1), language: 'es' });
    const text = await pdfText(res.rawPayload);
    expect(text).toContain('Registro de visitas');
    expect(text).toContain('Texto de los acuerdos');
  });
});

describe('who may export, and the record of it', () => {
  it('is for owners and admins, not every staff member', async () => {
    const site = await signUpAndSignIn(app);
    const staffCookie = await staffMemberOf(db, site);
    for (const format of ['csv', 'pdf'] as const) {
      expect((await exportOf({ cookie: staffCookie }, format)).statusCode).toBe(403);
      expect((await exportOf({ cookie: '' }, format)).statusCode).toBe(401);
    }
  });

  it('writes every export to the audit log with its dates', async () => {
    const site = await signUpAndSignIn(app);
    await visitorSignsIn(site, { firstName: 'Ana', lastName: 'Ruiz' });
    const range = { from: siteDay(-1), to: siteDay(1) };
    await exportOf(site, 'csv', range);
    await exportOf(site, 'pdf', range);
    const rows = await withTenant(db, await orgOf(site), (tx) =>
      tx
        .selectFrom('audit_log')
        .select('data')
        .where('action', '=', 'visits.exported')
        .orderBy('id')
        .execute(),
    );
    expect(rows.map((r) => r.data)).toEqual([
      { format: 'csv', ...range, visits: 1 },
      { format: 'pdf', ...range, visits: 1 },
    ]);
  });

  it('refuses a backwards range or more than a year at once', async () => {
    const site = await signUpAndSignIn(app);
    expect((await exportOf(site, 'csv', { from: siteDay(1), to: siteDay(-1) })).statusCode).toBe(
      400,
    );
    expect((await exportOf(site, 'csv', { from: '2024-01-01', to: '2025-06-01' })).statusCode).toBe(
      400,
    );
  });
});

describe('the fingerprint', () => {
  it('is computed exactly as the database computes it when a visitor signs', async () => {
    const title = 'Normas de inocuidad';
    const body = 'Lávese las manos.\n\nNo entre si está enfermo: ñ, ü, ¿?, ¡!';
    const { rows } = await sql<{
      hash: string;
    }>`SELECT app.revision_content_hash(${JSON.stringify({ en: 'x', es: title })}::jsonb, ${JSON.stringify({ en: 'y', es: body })}::jsonb, 'es') AS hash`.execute(
      db,
    );
    expect(wordingHash(title, body)).toBe(rows[0]?.hash);
  });
});

async function orgOf(site: SignedUp): Promise<string> {
  const token = site.cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = rows[0]?.org_id;
  if (!orgId) throw new Error('session not found');
  return orgId;
}
