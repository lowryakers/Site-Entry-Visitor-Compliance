// The visitor-entry procedure (decision 0031): filled from the site's own
// setup, owners and admins only, and a Word file with the site's name escaped.
import { ProcedureInfo } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { strFromU8, unzipSync } from 'fflate';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

const get = (url: string, cookie?: string) =>
  app.inject({ method: 'GET', url, headers: cookie ? { cookie } : {} });
const info = async (cookie: string) =>
  ProcedureInfo.parse((await get('/api/staff/procedure', cookie)).json());
const documentXml = (body: Buffer) =>
  strFromU8(unzipSync(new Uint8Array(body))['word/document.xml'] ?? new Uint8Array());

describe('the procedure data', () => {
  it('is filled from the site’s own setup', async () => {
    const site = await signUpAndSignIn(app);
    const data = await info(site.cookie);
    expect(data.organizationName).toBe('Acme Foods');
    expect(data.locationName).toBe('Plant 1');
    expect(data.visitorTypes.map((t) => t.name)).toEqual(
      expect.arrayContaining(['Guest', 'Contractor', 'Driver']),
    );
    expect(data.visitorTypes.find((t) => t.name === 'Contractor')?.asksInsurance).toBe(true);
    expect(data.retentionYears).toBe(2);
    expect(data.autoSignOutHours).toBe(12);
    expect(data.hasTablet).toBe(false);
    // The owner is on the host list from sign-up (decision 0017).
    expect(data.hostCount).toBe(1);
  });

  it('follows the setup when it changes', async () => {
    const site = await signUpAndSignIn(app);
    const tablet = await app.inject({
      method: 'POST',
      url: '/api/staff/entry-points/kiosk',
      headers: { ...fromOurSite, cookie: site.cookie },
    });
    expect(tablet.statusCode).toBe(200);
    expect((await info(site.cookie)).hasTablet).toBe(true);
    const settings = await app.inject({
      method: 'PUT',
      url: '/api/staff/settings',
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { expiredDocuments: 'warn', retentionYears: 5 },
    });
    expect(settings.statusCode).toBe(200);
    expect((await info(site.cookie)).retentionYears).toBe(5);
  });
});

describe('the Word file', () => {
  it('downloads as a .docx with the site’s name in it, never cached', async () => {
    const site = await signUpAndSignIn(app);
    const res = await get('/api/staff/procedure.docx', site.cookie);
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.headers['content-disposition']).toContain(
      'filename="visitor-and-contractor-entry-procedure.docx"',
    );
    expect(res.rawPayload.subarray(0, 2).toString()).toBe('PK');
    expect(documentXml(res.rawPayload)).toContain('Acme Foods');
  });

  it('escapes the site’s name', async () => {
    const site = await signUpAndSignIn(app, 'Ben & Jerry <Plant>');
    const xml = documentXml((await get('/api/staff/procedure.docx', site.cookie)).rawPayload);
    expect(xml).toContain('Ben &amp; Jerry &lt;Plant&gt;');
    expect(xml).not.toContain('<Plant>');
  });
});

describe('who can open it', () => {
  it('is for owners and admins: staff are refused, and nobody signed out gets in', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    const admin = await staffMemberOf(db, site, 'admin');
    for (const url of ['/api/staff/procedure', '/api/staff/procedure.docx']) {
      expect((await get(url, staff)).statusCode, url).toBe(403);
      expect((await get(url)).statusCode, url).toBe(401);
      expect((await get(url, admin)).statusCode, url).toBe(200);
    }
  });
});
