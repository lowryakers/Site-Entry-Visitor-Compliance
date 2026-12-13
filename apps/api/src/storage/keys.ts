// Object keys: <orgId>/<random uuid v4>. Never a name, an email or a file name,
// so a key in a log or a listing tells nobody anything about a visitor.
import { randomUUID } from 'node:crypto';

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const UUID_V4 = '[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}';
export const KEY_PATTERN = new RegExp(`^(${UUID})/(${UUID_V4})$`);

export function newObjectKey(orgId: string): string {
  if (!new RegExp(`^${UUID}$`).test(orgId)) throw new Error('not an organization id');
  return `${orgId}/${randomUUID()}`;
}

/** The organization a key belongs to, or null for a key this app did not make. */
export function orgOfKey(key: string): string | null {
  return KEY_PATTERN.exec(key)?.[1] ?? null;
}
