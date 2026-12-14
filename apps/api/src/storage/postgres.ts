// No bucket (S3_BUCKET unset: development, tests, CI). Files travel inside the
// request and are kept in Postgres exactly as before decision 0058; the entry
// page is told uploads: 'inline'. Every bucket method refuses, so code that
// forgets to check the mode fails loudly in tests rather than quietly.
import { StorageUnavailable } from './errors.ts';
import type { Storage } from './types.ts';

const off = (): Promise<never> => Promise.reject(new StorageUnavailable('off'));

export function postgresStorage(): Storage {
  return {
    driver: 'postgres',
    mode: 'inline',
    browserOrigins: [],
    presignPut: off,
    presignGet: off,
    head: off,
    readRange: off,
    delete: off,
    list: off,
    ping: () => Promise.resolve(),
    put: off,
    copy: off,
    sha256: off,
    getStream: off,
    stats: () => ({
      ok: 0,
      error: 0,
      timeout: 0,
      errors5m: 0,
      calls5m: 0,
      p50Ms5m: 0,
      p95Ms5m: 0,
      breaker: 'closed',
      inFlight: 0,
    }),
  };
}
