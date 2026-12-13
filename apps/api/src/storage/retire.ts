// The bucket's bookkeeping (decision 0058) is written only from src/storage.
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';

/**
 * Inside the attach transaction: the object the browser was allowed to PUT to
 * is listed for deletion, in the same transaction that records the copy. The
 * deletion job removes it (it is no document's or bill of lading's).
 */
export async function retireUploadedObject(tx: TenantTx, uploadedKey: string): Promise<void> {
  await sql`INSERT INTO storage.deletions (storage_key) VALUES (${uploadedKey})`.execute(tx);
}
