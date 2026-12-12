// The s3 driver against an S3-compatible server in this process (decision
// 0058): signed PUTs that hold the type and the length, signed GETs that work
// for 60 seconds, idempotent deletes, paged listing, and the guard that no
// bucket call is ever made inside a tenant transaction.
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { withTenant } from '../../src/db/tenant.ts';
import type { Database } from '../../src/db/database.ts';
import { s3Storage, S3_LIMITS } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { StorageInsideTransaction } from '../../src/storage/guard.ts';
import { createOrg, runtimeDatabase } from '../support/db.ts';
import { settingsFor, startS3Mock, type S3Mock } from '../support/s3-mock.ts';

const quiet = { info: () => undefined, warn: () => undefined };
let mock: S3Mock;
let storage: Storage;
let db: Database;

beforeAll(async () => {
  mock = await startS3Mock();
  storage = s3Storage(settingsFor(mock), quiet);
  db = runtimeDatabase();
});
afterAll(async () => {
  await mock.close();
  await db.destroy();
});

const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(2000, 7)]);
const put = (url: string, body: Buffer, headers: Record<string, string>) =>
  fetch(url, { method: 'PUT', body, headers });

describe('a signed PUT', () => {
  it('stores the file when sent exactly as signed', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    const ticket = await storage.presignPut(key, {
      contentType: 'application/pdf',
      size: PDF.length,
    });
    expect(ticket.url).toContain('X-Amz-Signature=');
    expect(new URL(ticket.url).searchParams.get('X-Amz-SignedHeaders')).toBe(
      'content-length;content-type;host',
    );
    expect(new URL(ticket.url).searchParams.get('X-Amz-Expires')).toBe('600');
    const res = await put(ticket.url, PDF, ticket.headers);
    expect(res.status).toBe(200);
    expect(await storage.head(key)).toMatchObject({
      size: PDF.length,
      contentType: 'application/pdf',
    });
  });

  it('is refused by the signature when the length differs', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    const ticket = await storage.presignPut(key, {
      contentType: 'application/pdf',
      size: PDF.length,
    });
    const res = await put(ticket.url, Buffer.concat([PDF, Buffer.from('x')]), ticket.headers);
    expect(res.status).toBe(403);
    expect(await res.text()).toContain('SignatureDoesNotMatch');
    expect(await storage.head(key)).toBeNull();
  });

  it('is refused by the signature when the type differs', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    const ticket = await storage.presignPut(key, {
      contentType: 'application/pdf',
      size: PDF.length,
    });
    const res = await put(ticket.url, PDF, { 'Content-Type': 'text/html' });
    expect(res.status).toBe(403);
    expect(await storage.head(key)).toBeNull();
  });
});

describe('reading back', () => {
  it('reads a range and a signed GET with the response headers fixed', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    mock.putObject(key, PDF, 'application/pdf');
    expect((await storage.readRange(key, 0, 4)).toString()).toBe('%PDF-');
    const url = await storage.presignGet(key, {
      contentType: 'application/pdf',
      filename: 'insurance.pdf',
    });
    expect(new URL(url).searchParams.get('X-Amz-Expires')).toBe('60');
    const res = await fetch(url);
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/pdf');
    expect(res.headers.get('content-disposition')).toBe('inline; filename="insurance.pdf"');
    expect(
      createHash('sha256')
        .update(Buffer.from(await res.arrayBuffer()))
        .digest('hex'),
    ).toBe(createHash('sha256').update(PDF).digest('hex'));
  });

  it('a tampered signed GET is refused', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    mock.putObject(key, PDF, 'application/pdf');
    const url = new URL(
      await storage.presignGet(key, { contentType: 'application/pdf', filename: 'x.pdf' }),
    );
    url.searchParams.set('response-content-type', 'text/html');
    expect((await fetch(url)).status).toBe(403);
  });
});

describe('delete and list', () => {
  it('deleting a missing object is success, twice', async () => {
    const key = `${crypto.randomUUID()}/${crypto.randomUUID()}`;
    mock.putObject(key, PDF, 'application/pdf');
    await storage.delete(key);
    await storage.delete(key);
    expect(mock.objects.has(key)).toBe(false);
  });

  it('lists a page at a time', async () => {
    const prefix = crypto.randomUUID();
    for (let i = 0; i < 5; i++) mock.putObject(`${prefix}/${String(i)}`, PDF, 'application/pdf');
    const seen: string[] = [];
    let next: string | undefined;
    let pages = 0;
    do {
      const page = await storage.list(`${prefix}/`, next, 2);
      seen.push(...page.objects.map((o) => o.key));
      next = page.next;
      pages++;
    } while (next);
    expect(pages).toBe(3);
    expect(seen.sort()).toEqual([0, 1, 2, 3, 4].map((i) => `${prefix}/${String(i)}`));
  });
});

describe('the transaction guard', () => {
  it('throws for any bucket call made inside a tenant transaction', async () => {
    const orgId = await createOrg(db);
    for (const call of [
      () => storage.head('a/b'),
      () => storage.readRange('a/b', 0, 1),
      () => storage.delete('a/b'),
      () => storage.list(''),
      () => storage.presignPut('a/b', { contentType: 'application/pdf', size: 1 }),
      () => storage.presignGet('a/b', { contentType: 'application/pdf', filename: 'x' }),
    ])
      await expect(
        withTenant(db, orgId, async () => {
          await call();
        }),
      ).rejects.toBeInstanceOf(StorageInsideTransaction);
  });

  it('allows the same calls before and after one', async () => {
    const orgId = await createOrg(db);
    await withTenant(db, orgId, () => Promise.resolve());
    await expect(storage.head('a/b')).resolves.toBeNull();
  });
});

describe('limits', () => {
  it('uses the decision 0058 numbers', () => {
    expect(S3_LIMITS).toMatchObject({
      connectTimeoutMs: 2000,
      requestTimeoutMs: 5000,
      readRangeTimeoutMs: 3000,
      attempts: 3,
      backoffBaseMs: 100,
      backoffCapMs: 1000,
      breakerThreshold: 5,
      breakerWindowMs: 30_000,
      breakerOpenMs: 30_000,
      maxInFlight: 8,
    });
  });
});
