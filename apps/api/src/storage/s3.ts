// The private bucket (decision 0058): S3-compatible, on the public internet, so
// every call has a connect and a request timeout, a total budget, the shared
// breaker and the in-flight cap. Presigning is local math and touches none of
// that. One log line per call: { op, ms, ok, code }, never a key, a URL or a
// credential.
import { Agent as HttpAgent } from 'node:http';
import { Agent as HttpsAgent } from 'node:https';
import type { Readable } from 'node:stream';
import { createHash } from 'node:crypto';
import {
  CopyObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { NodeHttpHandler } from '@smithy/node-http-handler';
import { StorageNotFound, StorageUnavailable } from './errors.ts';
import { assertOutsideTenantTx } from './guard.ts';
import { StorageMetrics, type Outcome } from './metrics.ts';
import {
  CircuitBreaker,
  ConcurrencyCap,
  StorageTimeout,
  withRetry,
  type BreakerState,
} from './resilience.ts';
import type { ListPage, ObjectHead, PresignedPut, Storage, StorageStats } from './types.ts';

export interface S3Settings {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** Development and tests only (a local MinIO or mock): bucket in the path, not the host. */
  forcePathStyle?: boolean;
}

/** The numbers decision 0058 fixes. Tests pass smaller ones to run quickly. */
export interface S3Limits {
  connectTimeoutMs: number;
  requestTimeoutMs: number;
  readRangeTimeoutMs: number;
  /** put and getStream (the backfill only, never on a visitor's path). */
  transferTimeoutMs: number;
  attempts: number;
  backoffBaseMs: number;
  backoffCapMs: number;
  breakerThreshold: number;
  breakerWindowMs: number;
  breakerOpenMs: number;
  maxInFlight: number;
}

export const S3_LIMITS: S3Limits = {
  connectTimeoutMs: 2_000,
  requestTimeoutMs: 5_000,
  readRangeTimeoutMs: 3_000,
  transferTimeoutMs: 30_000,
  attempts: 3,
  backoffBaseMs: 100,
  backoffCapMs: 1_000,
  breakerThreshold: 5,
  breakerWindowMs: 30_000,
  breakerOpenMs: 30_000,
  maxInFlight: 8,
};

export interface StorageLog {
  info: (obj: object, msg: string) => void;
  warn: (obj: object, msg: string) => void;
}

/** The browser's PUT goes here: the virtual-hosted bucket origin and the endpoint itself. */
export function bucketOrigins(settings: Pick<S3Settings, 'endpoint' | 'bucket'>): string[] {
  const endpoint = new URL(settings.endpoint);
  return [`${endpoint.protocol}//${settings.bucket}.${endpoint.host}`, endpoint.origin];
}

const errorCode = (err: unknown): string => {
  if (err instanceof StorageUnavailable) return err.reason;
  if (err instanceof StorageNotFound) return 'not_found';
  const e = err as { name?: string; code?: string; $metadata?: { httpStatusCode?: number } };
  const status = e.$metadata?.httpStatusCode;
  return status ? `http_${String(status)}` : (e.code ?? e.name ?? 'error');
};

const isNotFound = (err: unknown) => {
  const e = err as { name?: string; $metadata?: { httpStatusCode?: number } };
  return e.name === 'NotFound' || e.name === 'NoSuchKey' || e.$metadata?.httpStatusCode === 404;
};

/** A filename that is safe inside a quoted header value: letters, digits, dot, dash. */
const safeFilename = (name: string) => name.replace(/[^A-Za-z0-9._-]/g, '') || 'file';

export function s3Storage(
  settings: S3Settings,
  log: StorageLog,
  limits: S3Limits = S3_LIMITS,
): Storage {
  const agentOptions = { keepAlive: true, maxSockets: limits.maxInFlight * 2 };
  const client = new S3Client({
    endpoint: settings.endpoint,
    region: settings.region,
    forcePathStyle: settings.forcePathStyle === true,
    credentials: {
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
    },
    // Retries are ours (only for calls safe to repeat, inside the budget).
    maxAttempts: 1,
    // Checksums only where the API requires them: other providers than AWS do
    // not all accept the SDK's default CRC32 headers, and a browser PUT to a
    // presigned URL could never send them.
    requestChecksumCalculation: 'WHEN_REQUIRED',
    responseChecksumValidation: 'WHEN_REQUIRED',
    requestHandler: new NodeHttpHandler({
      connectionTimeout: limits.connectTimeoutMs,
      requestTimeout: limits.requestTimeoutMs,
      httpAgent: new HttpAgent(agentOptions),
      httpsAgent: new HttpsAgent(agentOptions),
    }),
  });
  const metrics = new StorageMetrics();
  const breaker = new CircuitBreaker({
    threshold: limits.breakerThreshold,
    windowMs: limits.breakerWindowMs,
    openMs: limits.breakerOpenMs,
    onChange: (from: BreakerState, to: BreakerState) => {
      log.warn({ storage: 'breaker', from, to }, `storage breaker ${to}`);
    },
  });
  const cap = new ConcurrencyCap(limits.maxInFlight);
  const Bucket = settings.bucket;

  /** Every network call goes through here, once per call (retries inside). */
  async function call<T>(
    op: string,
    o: { retry: boolean; budgetMs: number },
    work: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    assertOutsideTenantTx(op);
    const started = performance.now();
    let outcome: Outcome = 'error';
    let code = 'ok';
    // Breaker first, then the cap: neither waits, both fail at once.
    let admitted: { probe: boolean };
    let release: () => void;
    try {
      admitted = breaker.admit();
      try {
        release = cap.acquire();
      } catch (err) {
        if (admitted.probe) breaker.success(true); // the probe never ran; let the next one try
        throw err;
      }
    } catch (err) {
      code = errorCode(err);
      log.info({ storage: 'call', op, ms: 0, ok: false, code }, 'storage call');
      throw err;
    }
    try {
      const result = await withRetry(work, {
        attempts: o.retry ? limits.attempts : 1,
        baseMs: limits.backoffBaseMs,
        capMs: limits.backoffCapMs,
        budgetMs: o.budgetMs,
      });
      outcome = 'ok';
      breaker.success(admitted.probe);
      return result;
    } catch (err) {
      if (err instanceof StorageNotFound) {
        // A definite answer from a working bucket.
        outcome = 'not_found';
        code = 'not_found';
        breaker.success(admitted.probe);
        throw err;
      }
      outcome = err instanceof StorageTimeout ? 'timeout' : 'error';
      code = errorCode(err);
      breaker.failure(admitted.probe);
      throw err instanceof StorageUnavailable ? err : new StorageUnavailable('error');
    } finally {
      release();
      const ms = Math.round(performance.now() - started);
      metrics.record(ms, outcome);
      log.info(
        { storage: 'call', op, ms, ok: outcome === 'ok' || outcome === 'not_found', code },
        'storage call',
      );
    }
  }

  const send = async <T>(signal: AbortSignal, command: { input: unknown }): Promise<T> => {
    try {
      return (await client.send(command as never, { abortSignal: signal })) as T;
    } catch (err) {
      if (isNotFound(err)) throw new StorageNotFound();
      throw err;
    }
  };

  return {
    driver: 's3',
    mode: 'direct',
    browserOrigins: bucketOrigins(settings),

    async presignPut(key, file, expiresInSeconds = 600) {
      assertOutsideTenantTx('presignPut');
      const url = await getSignedUrl(
        client,
        new PutObjectCommand({
          Bucket,
          Key: key,
          ContentType: file.contentType,
          ContentLength: file.size,
        }),
        {
          expiresIn: expiresInSeconds,
          // Both in the signature: a different type or length is refused by the bucket.
          signableHeaders: new Set(['content-type', 'content-length']),
        },
      );
      const presigned: PresignedPut = {
        url,
        headers: { 'Content-Type': file.contentType },
        expiresAt: new Date(Date.now() + expiresInSeconds * 1000),
      };
      return presigned;
    },

    async presignGet(key, response, expiresInSeconds = 60) {
      assertOutsideTenantTx('presignGet');
      return getSignedUrl(
        client,
        new GetObjectCommand({
          Bucket,
          Key: key,
          ResponseContentType: response.contentType,
          ResponseContentDisposition: `inline; filename="${safeFilename(response.filename)}"`,
          ResponseCacheControl: 'private, no-store',
        }),
        { expiresIn: expiresInSeconds },
      );
    },

    async head(key) {
      try {
        return await call(
          'head',
          { retry: true, budgetMs: limits.requestTimeoutMs },
          async (signal) => {
            const r = await send<{
              ContentLength?: number;
              ContentType?: string;
              LastModified?: Date;
            }>(signal, new HeadObjectCommand({ Bucket, Key: key }));
            const head: ObjectHead = {
              size: r.ContentLength ?? 0,
              contentType: r.ContentType ?? null,
              lastModified: r.LastModified ?? null,
            };
            return head;
          },
        );
      } catch (err) {
        if (err instanceof StorageNotFound) return null;
        throw err;
      }
    },

    async readRange(key, start, end) {
      return call(
        'readRange',
        { retry: true, budgetMs: limits.readRangeTimeoutMs },
        async (signal) => {
          const r = await send<{ Body?: { transformToByteArray: () => Promise<Uint8Array> } }>(
            signal,
            new GetObjectCommand({
              Bucket,
              Key: key,
              Range: `bytes=${String(start)}-${String(end)}`,
            }),
          );
          if (!r.Body) return Buffer.alloc(0);
          return Buffer.from(await r.Body.transformToByteArray());
        },
      );
    },

    async delete(key) {
      try {
        await call('delete', { retry: true, budgetMs: limits.requestTimeoutMs }, async (signal) => {
          await send(signal, new DeleteObjectCommand({ Bucket, Key: key }));
        });
      } catch (err) {
        if (err instanceof StorageNotFound) return;
        throw err;
      }
    },

    async list(prefix, next, pageSize = 1000) {
      return call('list', { retry: true, budgetMs: limits.requestTimeoutMs }, async (signal) => {
        const r = await send<{
          Contents?: { Key?: string; LastModified?: Date }[];
          NextContinuationToken?: string;
          IsTruncated?: boolean;
        }>(
          signal,
          new ListObjectsV2Command({
            Bucket,
            Prefix: prefix,
            MaxKeys: pageSize,
            ...(next ? { ContinuationToken: next } : {}),
          }),
        );
        const page: ListPage = {
          objects: (r.Contents ?? []).flatMap((o) =>
            o.Key ? [{ key: o.Key, lastModified: o.LastModified ?? new Date(0) }] : [],
          ),
          ...(r.IsTruncated && r.NextContinuationToken ? { next: r.NextContinuationToken } : {}),
        };
        return page;
      });
    },

    async ping() {
      await call('ping', { retry: false, budgetMs: limits.requestTimeoutMs }, async (signal) => {
        await send(signal, new HeadBucketCommand({ Bucket }));
      });
    },

    async copy(fromKey, toKey, budgetMs = limits.requestTimeoutMs) {
      await call('copy', { retry: true, budgetMs }, async (signal) => {
        await send(
          signal,
          new CopyObjectCommand({
            Bucket,
            Key: toKey,
            // The source as "bucket/key", each part URL-encoded.
            CopySource: `${Bucket}/${fromKey.split('/').map(encodeURIComponent).join('/')}`,
          }),
        );
      });
    },

    async sha256(key, budgetMs = limits.requestTimeoutMs) {
      // The read and the hash are one call: the whole stream inside its budget,
      // the breaker and the cap, and retried from the start if it fails.
      return call('hash', { retry: true, budgetMs }, async (signal) => {
        const r = await send<{ Body?: AsyncIterable<Uint8Array> }>(
          signal,
          new GetObjectCommand({ Bucket, Key: key }),
        );
        if (!r.Body) throw new StorageNotFound();
        const hash = createHash('sha256');
        for await (const chunk of r.Body) hash.update(chunk);
        return hash.digest('hex');
      });
    },

    async put(key, body, contentType) {
      await call('put', { retry: false, budgetMs: limits.transferTimeoutMs }, async (signal) => {
        await send(
          signal,
          new PutObjectCommand({
            Bucket,
            Key: key,
            Body: body,
            ContentType: contentType,
            ContentLength: body.length,
          }),
        );
      });
    },

    async getStream(key) {
      return call('get', { retry: false, budgetMs: limits.transferTimeoutMs }, async (signal) => {
        const r = await send<{ Body?: Readable }>(
          signal,
          new GetObjectCommand({ Bucket, Key: key }),
        );
        if (!r.Body) throw new StorageNotFound();
        return r.Body;
      });
    },

    stats(): StorageStats {
      return { ...metrics.counts(), breaker: breaker.state, inFlight: cap.active };
    },
  };
}
