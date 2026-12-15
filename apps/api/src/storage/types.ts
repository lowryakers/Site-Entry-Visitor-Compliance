// The storage interface (decision 0058). Two drivers: 's3' (the private bucket)
// and 'postgres' (no bucket: files stay inside the request and the database, as
// before; every bucket method refuses). Callers never hold a database
// transaction across any of these (see guard.ts).
import type { Readable } from 'node:stream';
import type { BreakerState } from './resilience.ts';
import type { StorageCounts } from './metrics.ts';

export interface ObjectHead {
  size: number;
  contentType: string | null;
  lastModified: Date | null;
}

export interface ListedObject {
  key: string;
  lastModified: Date;
}

export interface ListPage {
  objects: ListedObject[];
  /** Pass back to get the next page; absent on the last. */
  next?: string;
}

export interface PresignedPut {
  url: string;
  /** Headers the browser must send with the PUT: they are signed. */
  headers: Record<string, string>;
  expiresAt: Date;
}

export interface StorageStats extends StorageCounts {
  breaker: BreakerState;
  inFlight: number;
}

export interface Storage {
  readonly driver: 's3' | 'postgres';
  /** 'direct' when the browser sends files to the bucket, 'inline' otherwise. */
  readonly mode: 'direct' | 'inline';
  /** Origins the browser connects to for its PUT (CSP connect-src). Empty when off. */
  readonly browserOrigins: readonly string[];
  /** Local math, no network: a PUT valid `expiresIn` seconds with type and length signed. */
  presignPut(
    key: string,
    file: { contentType: string; size: number },
    expiresInSeconds?: number,
  ): Promise<PresignedPut>;
  /** Local math, no network: a GET valid `expiresIn` seconds with fixed response headers. */
  presignGet(
    key: string,
    response: { contentType: string; filename: string },
    expiresInSeconds?: number,
  ): Promise<string>;
  /** Null when there is no such object. */
  head(key: string): Promise<ObjectHead | null>;
  /** Bytes start..end inclusive (fewer if the object is shorter). */
  readRange(key: string, start: number, end: number): Promise<Buffer>;
  /** A missing object is success. */
  delete(key: string): Promise<void>;
  list(prefix: string, next?: string, pageSize?: number): Promise<ListPage>;
  /** A cheap call that proves the bucket answers. */
  ping(): Promise<void>;
  /**
   * A copy of an object under a new key, made by the bucket itself (nothing
   * passes through the API). Safe to repeat, so retried within its budget.
   * StorageNotFound when the source is gone.
   */
  copy(fromKey: string, toKey: string, budgetMs?: number): Promise<void>;
  /**
   * The SHA-256 of the whole object, streamed through the hash, as hex.
   * budgetMs: a larger object's own budget (the safety video, decision 0089);
   * otherwise the request timeout.
   */
  sha256(key: string, budgetMs?: number): Promise<string>;
  /** Backfill only (scripts/storage-backfill.ts): one whole object up. Not retried. */
  put(key: string, body: Buffer, contentType: string): Promise<void>;
  /** Backfill only: the whole object as a stream, to hash it on the way through. */
  getStream(key: string): Promise<Readable>;
  stats(): StorageStats;
}
