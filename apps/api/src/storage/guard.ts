// No database transaction or pool connection is ever held open across a bucket
// call (decision 0058): the bucket is on the public internet, and a slow answer
// would hold a connection every check-in needs. withTenant marks the code that
// runs inside its transaction; a storage call made there throws in tests, so
// the whole API suite proves no route does it.
import { AsyncLocalStorage } from 'node:async_hooks';

const insideTenantTx = new AsyncLocalStorage<true>();

/** Runs work marked as inside a tenant transaction (withTenant calls this). */
export function markTenantTx<T>(work: () => Promise<T>): Promise<T> {
  return insideTenantTx.run(true, work);
}

/** Whether the guard throws: under the test runner, unless switched off for one test. */
const guardOn = () =>
  process.env.STORAGE_TX_GUARD !== 'off' &&
  (process.env.STORAGE_TX_GUARD === 'on' ||
    process.env.VITEST !== undefined ||
    process.env.NODE_ENV === 'test');

export class StorageInsideTransaction extends Error {
  override name = 'StorageInsideTransaction';
}

/** Called by every storage operation before it does anything. */
export function assertOutsideTenantTx(op: string): void {
  if (insideTenantTx.getStore() && guardOn())
    throw new StorageInsideTransaction(
      `storage.${op} was called inside a tenant transaction: do the bucket step before or after it`,
    );
}
