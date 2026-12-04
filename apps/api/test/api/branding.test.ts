import { Branding, EntryConfig, ErrorResponse } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { detectImageType } from '../../src/domain/logo.ts';
import { buildServer } from '../../src/server.ts';
import { signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';

// A real 1×1 PNG.
const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==',
  'base64',
);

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

const upload = (site: SignedUp, body: Buffer, contentType: string, cookie = site.cookie) =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/logo',
    payload: body,
    headers: { ...fromOurSite, cookie, 'content-type': contentType },
  });

describe('image detection', () => {
  it('goes by the bytes, not the name', () => {
    expect(detectImageType(PNG)).toBe('image/png');
    expect(detectImageType(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(detectImageType(Buffer.from('RIFF\0\0\0\0WEBPVP8 ', 'latin1'))).toBe('image/webp');
    expect(
      detectImageType(Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script/></svg>')),
    ).toBeNull();
  });
});

describe('the logo', () => {
  it('is uploaded by an owner and shown to visitors through the QR link', async () => {
    const site = await signUpAndSignIn(app);
    const res = await upload(site, PNG, 'image/png');
    expect(res.statusCode).toBe(200);
    const { logoUrl } = Branding.parse(res.json());
    expect(logoUrl).toMatch(/^\/api\/staff\/logo\?v=[0-9a-f]{16}$/);

    const config = EntryConfig.parse(
      (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
    );
    expect(config.site.logoUrl).toMatch(new RegExp(`^/api/entry/${site.entryToken}/logo\\?v=`));
    const image = await app.inject({ method: 'GET', url: config.site.logoUrl ?? '' });
    expect(image.statusCode).toBe(200);
    expect(image.headers['content-type']).toBe('image/png');
    expect(image.rawPayload.equals(PNG)).toBe(true);
  });

  it('refuses anything that is not a PNG, JPEG or WebP, whatever it claims to be', async () => {
    const site = await signUpAndSignIn(app);
    const svg = Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>',
    );
    const disguised = await upload(site, svg, 'image/png');
    expect(disguised.statusCode).toBe(400);
    expect(ErrorResponse.parse(disguised.json()).error.code).toBe('invalid_request');
    expect((await upload(site, svg, 'image/svg+xml')).statusCode).toBe(415);
  });

  it('refuses an image over 300 KB', async () => {
    const site = await signUpAndSignIn(app);
    const big = Buffer.concat([PNG, Buffer.alloc(310 * 1024)]);
    expect((await upload(site, big, 'image/png')).statusCode).toBe(413);
  });

  it('can be removed, and is only changed by owners and admins', async () => {
    const site = await signUpAndSignIn(app);
    await upload(site, PNG, 'image/png');
    const staff = await staffMemberOf(db, site);
    expect((await upload(site, PNG, 'image/png', staff)).statusCode).toBe(403);
    const removed = await app.inject({
      method: 'DELETE',
      url: '/api/staff/logo',
      headers: { ...fromOurSite, cookie: site.cookie },
    });
    expect(Branding.parse(removed.json()).logoUrl).toBeNull();
    const config = EntryConfig.parse(
      (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
    );
    expect(config.site.logoUrl).toBeNull();
  });

  it('is not served through another site’s QR link', async () => {
    const a = await signUpAndSignIn(app);
    const b = await signUpAndSignIn(app);
    await upload(a, PNG, 'image/png');
    expect(
      (await app.inject({ method: 'GET', url: `/api/entry/${b.entryToken}/logo` })).statusCode,
    ).toBe(404);
  });
});
