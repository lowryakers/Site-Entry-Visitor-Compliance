// Failure injection (decision 0058): the bucket hangs, answers 500, or refuses
// connections, and check-in must not slow down beyond the 3-second check, the
// site that needs the document gets a clear 503 inside 6 seconds, the breaker
// opens after 5 failures and then fails in under 50 ms, /api/health stays 200
// while /api/health/storage says degraded, the verifier settles what waited
// once the bucket is back, and the database pool never has anyone waiting.
// Real limits (decision 0058's numbers), not shortened ones.
import { EntryConfig, SignInResponse, StorageHealth, VisitSummaries } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDatabase, poolStats, type Database } from '../../src/db/database.ts';
import { buildServer } from '../../src/server.ts';
import { verifyPendingUploads } from '../../src/storage/jobs.ts';
import { s3Storage } from '../../src/storage/s3.ts';
import type { Storage } from '../../src/storage/types.ts';
import { StorageUnavailable } from '../../src/storage/errors.ts';
import { nextIp, signUpAndSignIn, type SignedUp } from '../support/accounts.ts';
import { TEST_DB } from '../support/env.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { fromOurSite } from '../support/http.ts';
import { closeOutbox } from '../support/outbox.ts';
import { settingsFor, startS3Mock, type Fault, type S3Mock } from '../support/s3-mock.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { day, fileRequest, pdfOf, putTo, ticketFrom } from '../support/uploads.ts';

// The API's own pool size (createDatabase's default).
const POOL_MAX = 10;

// The verifier works across every organization: this file has its own database.
isolatedDatabase('storage_failures');
let db: Database;
let mock: S3Mock;
const quiet = { info: () => undefined, warn: () => undefined };
const jobLog = { ...quiet, error: () => undefined };

beforeAll(async () => {
  db = createDatabase(TEST_DB.runtimeUrl, { max: POOL_MAX });
  mock = await startS3Mock();
});
afterAll(async () => {
  await mock.close();
  await db.destroy();
  await closeOutbox();
});

/** Samples the pool every 5 ms while `work` runs: the most waiting and checked out. */
async function watchingPool<T>(work: () => Promise<T>) {
  let maxWaiting = 0;
  let maxCheckedOut = 0;
  const timer = setInterval(() => {
    const s = poolStats(db);
    maxWaiting = Math.max(maxWaiting, s.waiting);
    maxCheckedOut = Math.max(maxCheckedOut, s.checkedOut);
  }, 5);
  try {
    const result = await work();
    return { result, maxWaiting, maxCheckedOut };
  } finally {
    clearInterval(timer);
  }
}

/** The bucket calls a Storage makes over the network (presigning is local math). */
const BUCKET_CALLS = ['head', 'readRange', 'delete', 'list', 'ping', 'copy', 'sha256'] as const;

/**
 * Samples the pool only while a bucket call is in flight: when a call starts,
 * every 2 ms while one is running, and when it returns or throws. Under CI
 * load the database work around a fast-failing call can take as long as the
 * call itself, so a sample taken outside the call measures that load, not
 * whether a connection is held across the wait. Inside the call, a correct
 * check-in holds none; one that held its transaction across it would hold one
 * in every sample.
 */
function inFlightPoolSampler(inner: Storage) {
  let armed = false;
  let active = 0;
  let samples = 0;
  let sum = 0;
  let timer: ReturnType<typeof setInterval> | undefined;
  const sample = () => {
    if (!armed) return;
    samples++;
    sum += poolStats(db).checkedOut;
  };
  const wrapped = new Proxy(inner, {
    get(target, prop, receiver) {
      const value: unknown = Reflect.get(target, prop, receiver);
      if (typeof value !== 'function') return value;
      if (!(BUCKET_CALLS as readonly (string | symbol)[]).includes(prop))
        return (value as (...a: unknown[]) => unknown).bind(target);
      return async (...args: unknown[]) => {
        sample();
        if (active++ === 0) timer = setInterval(sample, 2);
        try {
          return await (value as (...a: unknown[]) => Promise<unknown>).apply(target, args);
        } finally {
          if (--active === 0) clearInterval(timer);
          sample();
        }
      };
    },
  });
  return {
    storage: wrapped,
    async during<T>(work: () => Promise<T>) {
      armed = true;
      samples = 0;
      sum = 0;
      try {
        const result = await work();
        return { result, samples, mean: samples ? sum / samples : Number.NaN };
      } finally {
        armed = false;
      }
    },
  };
}

async function freshServer() {
  // A new driver each time: its own breaker, so each fault starts closed.
  const raw = s3Storage(settingsFor(mock), quiet);
  const sampler = inFlightPoolSampler(raw);
  const app = await buildServer({
    db,
    logLevel: 'silent',
    allowDraftPacks: true,
    storage: sampler.storage,
  });
  return { app, storage: raw, sampler };
}

async function signInRequest(app: FastifyInstance, site: SignedUp, uploadId?: string) {
  const config = EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );
  const request = validSignIn(typeByKey(config, 'contractor'), 'en', {
    firstName: 'Lee',
    lastName: 'Park',
  });
  return {
    ...request,
    documents: uploadId ? [{ kind: 'insurance' as const, uploadId }] : [],
  };
}

const post = (app: FastifyInstance, site: SignedUp, payload: object) =>
  app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload,
  });

async function timed<T>(work: () => Promise<T>): Promise<{ value: T; ms: number }> {
  const started = performance.now();
  const value = await work();
  return { value, ms: performance.now() - started };
}

/** An upload issued (the bucket is up) and sent, so only the check-in step meets the fault. */
async function issued(app: FastifyInstance, site: SignedUp, send = true) {
  const file = pdfOf(20_000);
  const { ticket } = await ticketFrom(app, `/api/entry/${site.entryToken}/uploads`, {
    kind: 'insurance',
    expiresOn: day(100),
    ...fileRequest(file),
  });
  if (!ticket) throw new Error('no ticket');
  if (send) expect((await putTo(ticket, file)).status).toBe(200);
  return ticket.uploadId;
}

const setPolicy = (app: FastifyInstance, site: SignedUp, expiredDocuments: 'warn' | 'block') =>
  app.inject({
    method: 'PUT',
    url: '/api/staff/settings',
    headers: { ...fromOurSite, cookie: site.cookie },
    payload: { expiredDocuments, retentionYears: 2 },
  });

const FAULTS: Exclude<Fault, 'none'>[] = ['hang', 'error500', 'refuse'];

describe.each(FAULTS)('the bucket %s', (fault) => {
  it('check-in stays fast at a warn site, the block site gets a clear 503, the breaker opens and fails fast, health stays 200, and the verifier settles it after', async () => {
    await mock.setFault('none');
    const { app, storage, sampler } = await freshServer();
    try {
      const warn = await signUpAndSignIn(app);
      const block = await signUpAndSignIn(app);
      expect((await setPolicy(app, block, 'block')).statusCode).toBe(200);

      // Baseline: a sign-in with no file, the bucket healthy.
      await post(app, warn, await signInRequest(app, warn)); // warm-up
      const base = await timed(async () => post(app, warn, await signInRequest(app, warn)));
      expect(base.value.statusCode).toBe(200);

      // Uploads issued and sent while the bucket was up.
      const warnUploads: string[] = [];
      for (let i = 0; i < 10; i++) warnUploads.push(await issued(app, warn));
      const blockUpload = await issued(app, block);
      const requests = await Promise.all(warnUploads.map((u) => signInRequest(app, warn, u)));
      const blockRequest = await signInRequest(app, block, blockUpload);

      await mock.setFault(fault);

      const watched = await watchingPool(async () => {
        // (a) the warn site: completes, the document pending, within base + 200 ms + 3 s.
        // Alone, and sampled only while its bucket calls are in flight, so
        // the pool shows what this sign-in holds while it waits: about
        // nothing (held across the bucket check, it would be one connection
        // in every sample).
        const alone = await sampler.during(() => timed(() => post(app, warn, requests[0] ?? {})));
        const first = alone.result;
        const pool = `[pool-in-flight] ${fault} avg=${alone.mean.toFixed(3)} n=${alone.samples}; sign-in ${first.ms.toFixed(0)} ms, base ${base.ms.toFixed(0)} ms`;
        process.stdout.write(`${pool}\n`);
        expect(
          alone.samples,
          `no sample while a bucket call was in flight: ${pool}`,
        ).toBeGreaterThan(0);
        expect(alone.mean, pool).toBeLessThan(0.5);
        expect(first.value.statusCode).toBe(200);
        const body = SignInResponse.parse(first.value.json());
        if (body.outcome !== 'signed_in') throw new Error('not signed in');
        expect(body.uploads[0]?.status).toBe('waiting');
        expect(first.ms).toBeLessThan(base.ms + 200 + 3000);

        // (b) the block site: the clear 503 inside 6 s.
        const stopped = await timed(() => post(app, block, blockRequest));
        expect(stopped.value.statusCode).toBe(503);
        expect(stopped.value.headers['retry-after']).toBe('10');
        expect(stopped.value.json()).toMatchObject({ error: { code: 'storage_unavailable' } });
        expect(stopped.ms).toBeLessThan(6000);

        // Nine more at once, each with its file, while the bucket is down
        // (about as many as the pool's 10): all complete, none waits on the pool.
        const crowd = await Promise.all(requests.slice(1).map((r) => post(app, warn, r)));
        expect(crowd.map((r) => r.statusCode)).toEqual(Array.from({ length: 9 }, () => 200));

        // (c) open after 5 failures; then a call fails in under 50 ms.
        for (let i = 0; i < 5 && storage.stats().breaker !== 'open'; i++)
          await storage.head('00000000-0000-4000-8000-000000000000/x').catch(() => undefined);
        expect(storage.stats().breaker).toBe('open');
        const fast = await timed(() => storage.head('a/b').catch((e: unknown) => e));
        expect(fast.value).toBeInstanceOf(StorageUnavailable);
        expect(fast.ms).toBeLessThan(50);
      });
      // (f) nobody ever waited for a database connection, and no more than the
      // pool's own were out.
      expect(watched.maxWaiting).toBe(0);
      expect(watched.maxCheckedOut).toBeLessThanOrEqual(POOL_MAX);

      // (d) the deploy health check does not care; the storage check does.
      expect((await app.inject({ method: 'GET', url: '/api/health' })).statusCode).toBe(200);
      const health = await app.inject({ method: 'GET', url: '/api/health/storage' });
      expect(health.statusCode).toBe(200);
      const h = StorageHealth.parse(health.json());
      expect(h).toMatchObject({ storage: 'degraded', breaker: 'open' });
      expect(h.pendingUploads).toBeGreaterThanOrEqual(10);
      expect(health.body).not.toMatch(/X-Amz|127\.0\.0\.1|TESTACCESSKEY/);

      // (e) the bucket returns: after the breaker's 30 s, the verifier settles both.
      await mock.setFault('none');
      const fresh = s3Storage(settingsFor(mock), quiet); // as after the 30 s, closed
      const { attached } = await verifyPendingUploads(db, fresh, jobLog);
      const visits = VisitSummaries.parse(
        (
          await app.inject({
            method: 'GET',
            // The log, not the on-site list: each sign-in by the same person replaced the last.
            url: '/api/staff/visits',
            headers: { cookie: warn.cookie },
          })
        ).json(),
      );
      const statuses = visits.flatMap((v) => v.documents.map((d) => d.upload)).filter(Boolean);
      expect(attached).toBe(10);
      expect(statuses.filter((s) => s === 'received')).toHaveLength(10);
      expect(statuses.filter((s) => s === 'waiting')).toHaveLength(0);
    } finally {
      await mock.setFault('none');
      await app.close();
    }
  }, 60_000);
});
