// Staff add a late document to a visit (decision 0045): the visitor sent the
// certificate after signing in. New rows only: the sign-in record never
// changes, the original state is always shown, and the file follows the same
// tenant, append-only and retention rules as any other document.
import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  SignInResponse,
  VisitDetail,
  VisitSummaries,
  type VisitDocument,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { buildServer } from '../../src/server.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
let admin: pg.Client;

// The nightly purge works across every organization: this file has its own database.
isolatedDatabase('late_documents');

beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
  admin = await adminClient();
});
afterAll(async () => {
  await app.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});

const PDF = Buffer.from('%PDF-1.4\n% a late certificate\n');
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==',
  'base64',
);
const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

const orgOf = async (site: SignedUp) => {
  const token = site.cookie.split('=')[1] ?? '';
  const r = await sql<{
    org_id: string;
  }>`SELECT org_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const orgId = r.rows[0]?.org_id;
  if (!orgId) throw new Error('no session');
  return orgId;
};

/** A visitor of this type signs in with no document; returns the visit's id. */
async function signsInWithout(site: SignedUp, typeKey: 'contractor' | 'guest', firstName = 'Dale') {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const request = validSignIn(typeByKey(config, typeKey), 'en', { firstName, lastName: 'Okafor' });
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: { ...request, documents: [] },
  });
  const body = SignInResponse.parse(res.json());
  if (body.outcome !== 'signed_in') throw new Error(`expected signed_in, got ${body.outcome}`);
  const log = VisitSummaries.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/visits',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
  const visit = log.find((v) => v.visitorName === `${firstName} Okafor`);
  if (!visit) throw new Error('visit not in the log');
  return visit.id;
}

/** A contractor who gave an expired certificate at sign-in. */
const signsInExpired = (site: SignedUp, firstName: string) =>
  signsInWithCertificate(site, firstName, day(-5));

/** A contractor who gave a certificate good until `expiresOn` at sign-in. */
async function signsInWithCertificate(site: SignedUp, firstName: string, expiresOn: string) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const request = validSignIn(typeByKey(config, 'contractor'), 'en', {
    firstName,
    lastName: 'Okafor',
  });
  await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: {
      ...request,
      documents: [{ kind: 'insurance', expiresOn, data: PDF.toString('base64') }],
    },
  });
  const log = VisitSummaries.parse(
    (
      await app.inject({
        method: 'GET',
        url: '/api/staff/visits',
        headers: { cookie: site.cookie },
      })
    ).json(),
  );
  const visit = log.find((v) => v.visitorName === `${firstName} Okafor`);
  if (!visit) throw new Error('visit not in the log');
  return visit.id;
}

const add = (
  cookie: string,
  visitId: string,
  {
    expiresOn = day(365),
    file = PDF,
    kind = 'insurance',
    type = 'application/pdf',
  }: { expiresOn?: string | null; file?: Buffer; kind?: string; type?: string } = {},
) =>
  app.inject({
    method: 'POST',
    url: `/api/staff/visits/${visitId}/documents/${kind}${expiresOn === null ? '' : `?expiresOn=${expiresOn}`}`,
    headers: { cookie, ...fromOurSite, 'content-type': type },
    payload: file,
    remoteAddress: nextIp(),
  });

const insurance = (detail: { documents: VisitDocument[] }) => {
  const [d] = detail.documents;
  if (!d) throw new Error('no insurance entry');
  return d;
};
const detailOf = async (site: SignedUp, visitId: string) =>
  VisitDetail.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/staff/visits/${visitId}`,
        headers: { cookie: site.cookie },
      })
    ).json(),
  );

describe('who may add a late file', () => {
  it('owners and admins can; staff get 403 and nothing is written', async () => {
    const site = await signUpAndSignIn(app);
    const ownerVisit = await signsInWithout(site, 'contractor', 'Own');
    const adminVisit = await signsInWithout(site, 'contractor', 'Adm');
    const staffVisit = await signsInWithout(site, 'contractor', 'Stf');
    expect((await add(site.cookie, ownerVisit)).statusCode).toBe(200);
    const adminCookie = await staffMemberOf(db, site, 'admin');
    expect((await add(adminCookie, adminVisit)).statusCode).toBe(200);
    const staffCookie = await staffMemberOf(db, site, 'staff');
    expect((await add(staffCookie, staffVisit)).statusCode).toBe(403);
    expect(insurance(await detailOf(site, staffVisit)).status).toBe('missing');
  });

  it("another site's visit is not found (404), and its file is never reachable", async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    const visitA = await signsInWithout(a, 'contractor');
    expect((await add(b.cookie, visitA)).statusCode).toBe(404);
    // A file added at site A is invisible to site B.
    const added = VisitDetail.parse((await add(a.cookie, visitA)).json());
    const documentId = insurance(added).documentId;
    const fromB = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${String(documentId)}`,
      headers: { cookie: b.cookie },
    });
    expect(fromB.statusCode).toBe(404);
    // And site B cannot delete it, even through the database as itself.
    const orgB = await orgOf(b);
    const deleted = await withTenant(db, orgB, (tx) =>
      tx
        .deleteFrom('documents')
        .where('id', '=', documentId ?? randomUUID())
        .executeTakeFirst(),
    ).catch(() => ({ numDeletedRows: 0n }));
    expect(deleted.numDeletedRows).toBe(0n);
  });
});

describe('what is refused', () => {
  it('a kind the visit was not asked for (400)', async () => {
    const site = await signUpAndSignIn(app);
    const guestVisit = await signsInWithout(site, 'guest');
    const res = await add(site.cookie, guestVisit);
    expect(res.statusCode).toBe(400);
    expect(res.body).toContain('not asked for on this visit');
  });

  it('a file over 8 MB (8,388,609 bytes), empty, or not a photo or PDF', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    const tooBig = Buffer.concat([PDF, Buffer.alloc(8 * 1024 * 1024 + 1 - PDF.length, 32)]);
    expect(tooBig.length).toBe(8_388_609);
    const big = await add(site.cookie, visitId, { file: tooBig });
    expect(big.statusCode).toBe(400);
    expect(big.body).toContain('8 MB or less');
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const html = Buffer.from('<!doctype html><script>alert(1)</script>');
    for (const file of [svg, html]) {
      const res = await add(site.cookie, visitId, { file, type: 'application/pdf' });
      expect(res.statusCode).toBe(400);
      expect(res.body).toContain('photo or a PDF');
    }
    expect((await add(site.cookie, visitId, { file: Buffer.alloc(0) })).statusCode).toBe(400);
    expect(insurance(await detailOf(site, visitId)).status).toBe('missing');
  });

  it('a missing or impossible expiration date (400)', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    for (const expiresOn of [null, '2026-13-40', 'tomorrow']) {
      expect((await add(site.cookie, visitId, { expiresOn })).statusCode, String(expiresOn)).toBe(
        400,
      );
    }
  });
});

describe('only while the document is missing or expired (decision 0045)', () => {
  /** What was written for this visit: its document links, the late files and their audit rows. */
  const written = async (site: SignedUp, visitId: string) =>
    withTenant(db, await orgOf(site), async (tx) => ({
      links: (
        await tx
          .selectFrom('visit_documents')
          .select('source')
          .where('visit_id', '=', visitId)
          .orderBy('source')
          .execute()
      ).map((l) => l.source),
      documents: Number(
        (
          await tx
            .selectFrom('documents')
            .select((e) => e.fn.countAll().as('n'))
            .executeTakeFirstOrThrow()
        ).n,
      ),
      audit: Number(
        (
          await tx
            .selectFrom('audit_log')
            .select((e) => e.fn.countAll().as('n'))
            .where('action', '=', 'visit.document_added_later')
            .executeTakeFirstOrThrow()
        ).n,
      ),
    }));

  it('current refused: a current sign-in certificate takes no late file (400, nothing written)', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithCertificate(site, 'Cur', day(200));
    const before = await written(site, visitId);
    expect(before.links).toEqual(['sign_in']);
    const res = await add(site.cookie, visitId);
    expect(res.statusCode).toBe(400);
    expect(res.json()).toMatchObject({
      error: { message: 'That document is already on file and current' },
    });
    expect(await written(site, visitId)).toEqual(before);
    expect(insurance(await detailOf(site, visitId))).toMatchObject({
      status: 'current',
      source: 'sign_in',
      expiresOn: day(200),
    });
  });

  it('missing ok: a certificate not given at sign-in can be added', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor', 'Mis');
    const res = await add(site.cookie, visitId);
    expect(res.statusCode).toBe(200);
    expect(insurance(VisitDetail.parse(res.json()))).toMatchObject({
      status: 'current',
      source: 'staff_later',
      atSignIn: 'missing',
    });
    expect((await written(site, visitId)).links).toEqual(['staff_later']);
  });

  it('expired ok: a certificate expired at sign-in can be replaced by a late one', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInExpired(site, 'Old');
    const res = await add(site.cookie, visitId);
    expect(res.statusCode).toBe(200);
    expect(insurance(VisitDetail.parse(res.json()))).toMatchObject({
      status: 'current',
      source: 'staff_later',
      atSignIn: 'expired',
    });
    expect((await written(site, visitId)).links).toEqual(['sign_in', 'staff_later']);
  });

  it('after-current-late refused: once a current late file is shown, another is refused', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor', 'Twice');
    expect((await add(site.cookie, visitId)).statusCode).toBe(200);
    const before = await written(site, visitId);
    const again = await add(site.cookie, visitId, { file: PNG, type: 'image/png' });
    expect(again.statusCode).toBe(400);
    expect(again.json()).toMatchObject({
      error: { message: 'That document is already on file and current' },
    });
    expect(await written(site, visitId)).toEqual(before);
  });
});

describe('what a late file records', () => {
  it('shows the new file, who added it and when, and the state at sign-in, everywhere', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    const res = await add(site.cookie, visitId, { file: PNG, type: 'image/png' });
    expect(res.statusCode).toBe(200);
    const d = insurance(VisitDetail.parse(res.json()));
    expect(d).toMatchObject({
      status: 'current',
      expiresOn: day(365),
      source: 'staff_later',
      addedByName: expect.any(String) as string,
      atSignIn: 'missing',
      atSignInExpiresOn: null,
    });
    expect(Date.parse(d.addedAt ?? '')).toBeGreaterThan(Date.now() - 60_000);
    // The visit log and the on-site list say the same.
    const log = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/visits',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(insurance(log.find((v) => v.id === visitId) ?? { documents: [] })).toMatchObject({
      status: 'current',
      atSignIn: 'missing',
      source: 'staff_later',
    });
    const onSite = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/on-site',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    // No longer flagged: the insurance on file is current.
    expect(insurance(onSite.find((v) => v.id === visitId) ?? { documents: [] }).status).toBe(
      'current',
    );
  });

  it('a late file that has already expired is recorded, and the visit stays flagged', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    const d = insurance(
      VisitDetail.parse((await add(site.cookie, visitId, { expiresOn: day(-1) })).json()),
    );
    expect(d).toMatchObject({ status: 'expired', source: 'staff_later', atSignIn: 'missing' });
    const onSite = VisitSummaries.parse(
      (
        await app.inject({
          method: 'GET',
          url: '/api/staff/on-site',
          headers: { cookie: site.cookie },
        })
      ).json(),
    );
    expect(insurance(onSite.find((v) => v.id === visitId) ?? { documents: [] }).status).toBe(
      'expired',
    );
  });

  it('keeps an expired sign-in certificate as the state at sign-in', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInExpired(site, 'Exp');
    const d = insurance(VisitDetail.parse((await add(site.cookie, visitId)).json()));
    expect(d).toMatchObject({ status: 'current', atSignIn: 'expired', atSignInExpiresOn: day(-5) });
  });

  it('a current late file can follow an expired one, and the newest is shown', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    expect((await add(site.cookie, visitId, { expiresOn: day(-1) })).statusCode).toBe(200);
    const second = await add(site.cookie, visitId, {
      expiresOn: day(400),
      file: PNG,
      type: 'image/png',
    });
    expect(second.statusCode).toBe(200);
    expect(insurance(VisitDetail.parse(second.json())).expiresOn).toBe(day(400));
    const links = await withTenant(db, await orgOf(site), (tx) =>
      tx.selectFrom('visit_documents').select('source').where('visit_id', '=', visitId).execute(),
    );
    expect(links.map((l) => l.source)).toEqual(['staff_later', 'staff_later']);
  });

  it('leaves the sign-in rows and what the visit was asked for byte for byte as they were', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInExpired(site, 'Orig');
    const snapshot = async () => {
      const { rows } = await admin.query(
        `SELECT row_to_json(v)::text AS visit,
                (SELECT json_agg(vd ORDER BY vd.document_id)::text FROM visit_documents vd
                  WHERE vd.visit_id = v.id AND vd.source = 'sign_in') AS links,
                (SELECT json_agg(json_build_object('id', d.id, 'sha256', d.sha256, 'expires', d.expires_on, 'bytes', encode(d.data, 'hex')) ORDER BY d.id)::text
                   FROM documents d JOIN visit_documents vd ON vd.document_id = d.id
                  WHERE vd.visit_id = v.id AND vd.source = 'sign_in') AS files
           FROM visits v WHERE v.id = $1`,
        [visitId],
      );
      return rows[0] as { visit: string; links: string; files: string };
    };
    const before = await snapshot();
    expect((await add(site.cookie, visitId)).statusCode).toBe(200);
    expect(await snapshot()).toEqual(before);
  });

  it('writes one audit row: the actor, the visit, the file hash and the note; no name', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor', 'Audit');
    const d = insurance(VisitDetail.parse((await add(site.cookie, visitId)).json()));
    const rows = await withTenant(db, await orgOf(site), (tx) =>
      tx
        .selectFrom('audit_log')
        .select(['actor_type', 'actor_id', 'subject_type', 'subject_id', 'data'])
        .where('action', '=', 'visit.document_added_later')
        .execute(),
    );
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({ actor_type: 'user', subject_type: 'visit', subject_id: visitId });
    expect(row?.actor_id).toEqual(expect.any(String));
    const sha256 = (await admin.query('SELECT sha256 FROM documents WHERE id = $1', [d.documentId]))
      .rows[0] as { sha256: string };
    expect(row?.data).toEqual({
      visitId,
      kind: 'insurance',
      documentId: d.documentId,
      expiresOn: day(365),
      sha256: sha256.sha256,
      atSignIn: 'missing',
      note: 'added by staff after sign-in',
    });
    expect(JSON.stringify(row?.data)).not.toContain('Audit');
  });

  it('downloads through the existing document route, sandboxed', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    const d = insurance(VisitDetail.parse((await add(site.cookie, visitId)).json()));
    const file = await app.inject({
      method: 'GET',
      url: `/api/staff/documents/${String(d.documentId)}`,
      headers: { cookie: site.cookie },
    });
    expect(file.statusCode).toBe(200);
    expect(file.headers['content-type']).toBe('application/pdf');
    expect(file.headers['content-security-policy']).toBe(
      "sandbox; default-src 'none'; img-src 'self'",
    );
    expect(file.headers['x-content-type-options']).toBe('nosniff');
    expect(file.rawPayload.equals(PDF)).toBe(true);
  });

  it('can never be offered by the visitor phone: no token for it exists anywhere', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    const res = await add(site.cookie, visitId);
    expect(res.body).not.toMatch(/token/i);
    const d = insurance(VisitDetail.parse(res.json()));
    const { rows } = await admin.query('SELECT token_hash FROM documents WHERE id = $1', [
      d.documentId,
    ]);
    expect((rows[0] as { token_hash: string }).token_hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('says both facts in the spreadsheet and the audit packet', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor', 'Export');
    expect((await add(site.cookie, visitId, { expiresOn: '2030-06-30' })).statusCode).toBe(200);
    const today = day(0);
    const csv = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.csv?from=${day(-1)}&to=${day(1)}&language=en`,
      headers: { cookie: site.cookie },
    });
    expect(csv.statusCode).toBe(200);
    const csvText = csv.body.replace(/\s+/g, ' ');
    expect(csvText).toMatch(
      new RegExp(
        `Certificate of insurance: added later by [^,]+ on ${today}, good until 2030-06-30 \\(not given at sign-in\\)`,
      ),
    );
    const pdf = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.pdf?from=${day(-1)}&to=${day(1)}&language=en`,
      headers: { cookie: site.cookie },
    });
    expect(pdf.statusCode).toBe(200);
    const doc = await getDocument({ data: new Uint8Array(pdf.rawPayload), useSystemFonts: false })
      .promise;
    const pages: string[] = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const content = await (await doc.getPage(i)).getTextContent();
      pages.push(content.items.map((item) => ('str' in item ? item.str : '')).join(' '));
    }
    const text = pages.join(' ').replace(/\s+/g, ' ');
    expect(text).toContain('(not given at sign-in)');
    expect(text).toContain('good until 2030-06-30');
    const es = await app.inject({
      method: 'GET',
      url: `/api/staff/exports/visits.csv?from=${day(-1)}&to=${day(1)}&language=es`,
      headers: { cookie: site.cookie },
    });
    expect(es.body).toContain('(no se entregó al registrarse)');
  });
});

describe('the rules every document follows still hold', () => {
  it('both tables refuse UPDATE and DELETE of a late row', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor');
    const d = insurance(VisitDetail.parse((await add(site.cookie, visitId)).json()));
    const orgId = await orgOf(site);
    const attempts = [
      () =>
        withTenant(db, orgId, (tx) =>
          tx
            .updateTable('visit_documents')
            .set({ current: false })
            .where('document_id', '=', d.documentId ?? '')
            .execute(),
        ),
      () =>
        withTenant(db, orgId, (tx) =>
          tx
            .deleteFrom('visit_documents')
            .where('document_id', '=', d.documentId ?? '')
            .execute(),
        ),
      () =>
        withTenant(db, orgId, (tx) =>
          tx
            .updateTable('documents')
            .set({ expires_on: '2099-01-01' })
            .where('id', '=', d.documentId ?? '')
            .execute(),
        ),
      () =>
        withTenant(db, orgId, (tx) =>
          tx
            .deleteFrom('documents')
            .where('id', '=', d.documentId ?? '')
            .execute(),
        ),
    ];
    for (const attempt of attempts) expect(await sqlstateOf(attempt)).not.toBeNull();
    expect(insurance(await detailOf(site, visitId)).source).toBe('staff_later');
  });

  it('a late row must say who added it and when; a sign-in row must not', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInExpired(site, 'Chk');
    const orgId = await orgOf(site);
    const docId = (
      await admin.query(`SELECT document_id FROM visit_documents WHERE visit_id = $1`, [visitId])
    ).rows[0] as { document_id: string };
    const insert = (values: object) =>
      withTenant(db, orgId, (tx) =>
        tx
          .insertInto('visit_documents')
          .values({
            org_id: orgId,
            visit_id: visitId,
            document_id: docId.document_id,
            current: true,
            ...values,
          })
          .execute(),
      );
    expect(await sqlstateOf(() => insert({ source: 'staff_later' }))).toBe('23514');
  });

  it('the nightly purge removes a purged visit’s late link, then the late file once past retention', async () => {
    const site = await signUpAndSignIn(app);
    const visitId = await signsInWithout(site, 'contractor', 'Purge');
    const d = insurance(VisitDetail.parse((await add(site.cookie, visitId)).json()));
    // The visit is older than the site's retention (2 years by default).
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE visits SET signed_in_at = now() - interval '3 years',
              signed_out_at = now() - interval '3 years' + interval '1 hour', signed_out_method = 'self'
        WHERE id = $1`,
      [visitId],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    await sql`SELECT app.purge_expired_records()`.execute(db);
    const count = async (q: string) =>
      Number((await admin.query<{ n: string }>(q, [d.documentId])).rows[0]?.n);
    expect(await count('SELECT count(*) AS n FROM visit_documents WHERE document_id = $1')).toBe(0);
    // Uploaded today: kept until it is itself past the retention period (decision 0045).
    expect(await count('SELECT count(*) AS n FROM documents WHERE id = $1')).toBe(1);
    await admin.query('SET session_replication_role = replica');
    await admin.query(
      `UPDATE documents SET uploaded_at = now() - interval '3 years' WHERE id = $1`,
      [d.documentId],
    );
    await admin.query('SET session_replication_role = DEFAULT');
    await sql`SELECT app.purge_expired_records()`.execute(db);
    expect(await count('SELECT count(*) AS n FROM documents WHERE id = $1')).toBe(0);
  });

  it('deleting the site leaves nothing of a late file', async () => {
    const site = await signUpAndSignIn(app);
    const orgId = await orgOf(site);
    const visitId = await signsInWithout(site, 'contractor', 'Gone');
    const d = insurance(VisitDetail.parse((await add(site.cookie, visitId)).json()));
    await admin.query('SELECT app.delete_organization($1)', [orgId]);
    for (const [table, column] of [
      ['documents', 'id'],
      ['visit_documents', 'document_id'],
    ] as const) {
      const { rows } = await admin.query(
        `SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`,
        [d.documentId],
      );
      expect((rows[0] as { n: number }).n, table).toBe(0);
    }
    const { rows } = await admin.query(
      'SELECT count(*)::int AS n FROM audit_log WHERE org_id = $1',
      [orgId],
    );
    expect((rows[0] as { n: number }).n).toBe(0);
  });
});
