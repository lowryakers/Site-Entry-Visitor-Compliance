// The browser's PUT goes to the bucket (decision 0058), so the bucket's origins
// must be in the page CSP's connect-src, or the browser blocks the upload.
// Only when the bucket is on, and nothing else in the policy changes.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import {
  CONTENT_SECURITY_POLICY,
  contentSecurityPolicy,
  pageSecurityHeaders,
} from '../../src/http/security-headers.ts';
import { buildServer } from '../../src/server.ts';
import { bucketOrigins, s3Storage } from '../../src/storage/s3.ts';
import { runtimeDatabase } from '../support/db.ts';

const settings = {
  endpoint: 'https://storage.example.com',
  bucket: 'entrisa-uploads',
  region: 'us-west-2',
  accessKeyId: 'AKIDEXAMPLE',
  secretAccessKey: 'not-a-real-secret',
};
const quiet = { info: () => undefined, warn: () => undefined };

let db: Database;
let on: FastifyInstance;
let off: FastifyInstance;
beforeAll(async () => {
  const root = mkdtempSync(join(tmpdir(), 'web-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
  db = runtimeDatabase();
  on = await buildServer({
    db,
    logLevel: 'silent',
    webRoot: root,
    storage: s3Storage(settings, quiet),
  });
  off = await buildServer({ db, logLevel: 'silent', webRoot: root });
});
afterAll(async () => {
  await on.close();
  await off.close();
  await db.destroy();
});

const csp = async (app: FastifyInstance, url: string) =>
  String(
    (await app.inject({ method: 'GET', url, headers: { host: 'localhost:5173' } })).headers[
      'content-security-policy'
    ],
  );
const directive = (policy: string, name: string) =>
  policy.split('; ').find((d) => d.startsWith(`${name} `)) ?? '';

describe('with the bucket on', () => {
  it('every page lets the browser connect to the bucket, virtual-hosted and endpoint', async () => {
    for (const url of ['/', '/login', '/e/some-token', '/no-such-page']) {
      const policy = await csp(on, url);
      expect(directive(policy, 'connect-src')).toBe(
        "connect-src 'self' https://entrisa-uploads.storage.example.com https://storage.example.com",
      );
    }
  });

  it('every page lets the safety video play from the bucket, and nothing else from it (decision 0089)', async () => {
    for (const url of ['/', '/e/some-token', '/i/some-token']) {
      const policy = await csp(on, url);
      expect(directive(policy, 'media-src')).toBe(
        "media-src 'self' https://entrisa-uploads.storage.example.com https://storage.example.com",
      );
      // The bucket is never a source of script, style, image, font or frame.
      for (const name of ['default-src', 'script-src', 'style-src', 'img-src', 'font-src'])
        expect(directive(policy, name)).not.toContain('storage.example.com');
    }
  });

  it('changes nothing else in the policy', async () => {
    const policy = await csp(on, '/');
    // connect-src gains the bucket (above), and media-src is added for it (decision 0089).
    const others = (p: string) =>
      p.split('; ').filter((d) => !d.startsWith('connect-src ') && !d.startsWith('media-src '));
    expect(others(policy)).toEqual(others(CONTENT_SECURITY_POLICY));
    expect(policy).not.toContain(settings.secretAccessKey);
    expect(policy).not.toContain(settings.accessKeyId);
  });
});

describe('without a bucket', () => {
  it('connect-src stays self only', async () => {
    expect(directive(await csp(off, '/'), 'connect-src')).toBe("connect-src 'self'");
    // No media-src: default-src 'self' covers the video served by this API.
    expect(directive(await csp(off, '/'), 'media-src')).toBe('');
    expect(await csp(off, '/')).toBe(CONTENT_SECURITY_POLICY);
  });
});

describe('the preview server the browser tests use', () => {
  it('sends the same policy as the API for the same bucket', () => {
    const origins = bucketOrigins(settings);
    expect(pageSecurityHeaders(false, origins)['content-security-policy']).toBe(
      contentSecurityPolicy(origins),
    );
  });
});
