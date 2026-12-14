// The editor gaps closed by decision 0078: a copy of a visitor type, and a
// site's own words for the company and host fields. Reordering questions was
// already there (TypeEditor's up and down buttons save the new order; see
// content.test.ts and the setup browser test).
import { EntryConfig, SiteContent, VisitorTypeDuplicated, type FieldLabels } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

let db: Database;
let app: FastifyInstance;
let site: SignedUp;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
  site = await signUpAndSignIn(app, 'Editor Foods');
});
afterAll(async () => {
  await app.close();
  await db.destroy();
  await closeOutbox();
});

const send = (method: 'POST' | 'PUT', url: string, cookie: string, payload?: object) =>
  app.inject({ method, url, headers: { ...fromOurSite, cookie }, ...(payload ? { payload } : {}) });
const content = async (cookie = site.cookie) =>
  SiteContent.parse(
    (await app.inject({ method: 'GET', url: '/api/staff/content', headers: { cookie } })).json(),
  );
const entry = async () =>
  EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );

describe('duplicating a visitor type', () => {
  it('copies its questions, documents and agreements, named as a copy in both languages, not yet offered', async () => {
    const before = await content();
    const source = before.visitorTypes.find((t) => t.key === 'contractor');
    if (!source) throw new Error('no contractor type');
    const res = await send('POST', `/api/staff/visitor-types/${source.id}/duplicate`, site.cookie);
    expect(res.statusCode, res.body).toBe(200);
    const { id, content: after } = VisitorTypeDuplicated.parse(res.json());
    const copy = after.visitorTypes.find((t) => t.id === id);
    expect(copy).toEqual({
      id,
      key: 'contractor_copy',
      name: { en: 'Contractor (copy)', es: 'Contratista (copia)' },
      active: false,
      questions: source.questions,
      agreementIds: source.agreementIds,
      documents: source.documents,
    });
    // The source is untouched, and visitors are not shown the copy until it is turned on.
    expect(after.visitorTypes.find((t) => t.id === source.id)).toEqual(source);
    expect((await entry()).visitorTypes.map((t) => t.id)).not.toContain(id);
    // A second copy gets its own key.
    const again = VisitorTypeDuplicated.parse(
      (await send('POST', `/api/staff/visitor-types/${source.id}/duplicate`, site.cookie)).json(),
    );
    expect(again.content.visitorTypes.find((t) => t.id === again.id)?.key).toBe(
      'contractor_copy_2',
    );
  });

  it('keeps a long name within 80 characters', async () => {
    const created = SiteContent.parse(
      (
        await send('POST', '/api/staff/visitor-types', site.cookie, {
          name: { en: 'A'.repeat(80), es: 'B'.repeat(80) },
        })
      ).json(),
    );
    const long = created.visitorTypes.find((t) => t.name.en === 'A'.repeat(80));
    if (!long) throw new Error('not created');
    const { id, content: after } = VisitorTypeDuplicated.parse(
      (await send('POST', `/api/staff/visitor-types/${long.id}/duplicate`, site.cookie)).json(),
    );
    const name = after.visitorTypes.find((t) => t.id === id)?.name;
    expect(name?.en).toBe(`${'A'.repeat(73)} (copy)`);
    expect(name?.es).toBe(`${'B'.repeat(72)} (copia)`);
  });

  it('is for owners and admins, within their own site', async () => {
    const source = (await content()).visitorTypes[0];
    if (!source) throw new Error('no type');
    const staff = await staffMemberOf(db, site);
    expect(
      (await send('POST', `/api/staff/visitor-types/${source.id}/duplicate`, staff)).statusCode,
    ).toBe(403);
    const other = await signUpAndSignIn(app, 'Other Co');
    expect(
      (await send('POST', `/api/staff/visitor-types/${source.id}/duplicate`, other.cookie))
        .statusCode,
    ).toBe(404);
  });
});

describe("a site's own words for the company and host fields", () => {
  const labels: FieldLabels = {
    company: { en: 'Carrier', es: 'Transportista' },
    host: { en: 'Which dock office?' },
  };

  it('reach the visitor screens, and clearing them brings back the app’s words', async () => {
    expect((await entry()).site.fieldLabels).toEqual({});
    const res = await send('PUT', '/api/staff/field-labels', site.cookie, labels);
    expect(res.statusCode, res.body).toBe(200);
    expect(SiteContent.parse(res.json()).fieldLabels).toEqual(labels);
    expect((await entry()).site.fieldLabels).toEqual(labels);
    const cleared = await send('PUT', '/api/staff/field-labels', site.cookie, {});
    expect(SiteContent.parse(cleared.json()).fieldLabels).toEqual({});
    expect((await entry()).site.fieldLabels).toEqual({});
  });

  it('refuses a field that cannot be renamed, an empty or overlong label, and plain staff', async () => {
    for (const bad of [
      { email: { en: 'Mail' } },
      { company: { en: '' } },
      { company: { en: 'x'.repeat(81) } },
      { company: { es: 'Transportista' } },
    ]) {
      expect((await send('PUT', '/api/staff/field-labels', site.cookie, bad)).statusCode).toBe(400);
    }
    const staff = await staffMemberOf(db, site);
    expect((await send('PUT', '/api/staff/field-labels', staff, labels)).statusCode).toBe(403);
  });
});
