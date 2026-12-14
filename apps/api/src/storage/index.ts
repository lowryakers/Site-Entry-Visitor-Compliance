// The one place a Storage is made: the bucket when its settings are present,
// otherwise the postgres driver (files stay in the request and the database).
import { postgresStorage } from './postgres.ts';
import { s3Storage, type S3Limits, type S3Settings, type StorageLog } from './s3.ts';
import type { Storage } from './types.ts';

export type { Storage } from './types.ts';
export { StorageNotFound, StorageUnavailable } from './errors.ts';

export function createStorage(
  settings: S3Settings | null,
  log: StorageLog,
  limits?: S3Limits,
): Storage {
  return settings ? s3Storage(settings, log, limits) : postgresStorage();
}
