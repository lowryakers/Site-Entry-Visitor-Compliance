// Every industry pack in /packs, validated. A malformed pack stops start-up
// rather than failing for the first customer who picks it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Pack } from '@app/shared';
import { z } from 'zod';

export const PACKS_DIR = fileURLToPath(new URL('../../../../packs/', import.meta.url));

export class PackError extends Error {
  override name = 'PackError';
}

/**
 * The packs sign-up offers (decision 0033): reviewed packs, and packs marked
 * signUp "offer". ALLOW_DRAFT_PACKS (development, staging) offers every pack.
 */
export function offeredAtSignUp(
  packs: ReadonlyMap<string, Pack>,
  allowDraftPacks: boolean,
): ReadonlyMap<string, Pack> {
  return new Map(
    [...packs].filter(
      ([, pack]) => allowDraftPacks || pack.status === 'reviewed' || pack.signUp === 'offer',
    ),
  );
}

export function loadPacks(dir: string = PACKS_DIR): ReadonlyMap<string, Pack> {
  const packs = new Map<string, Pack>();
  for (const file of readdirSync(dir)
    .filter((f) => f.endsWith('.json'))
    .sort()) {
    const raw: unknown = JSON.parse(readFileSync(join(dir, file), 'utf8'));
    const parsed = Pack.safeParse(raw);
    if (!parsed.success) {
      throw new PackError(`packs/${file} is invalid:\n${z.prettifyError(parsed.error)}`);
    }
    if (`${parsed.data.id}.json` !== file) {
      throw new PackError(
        `packs/${file} declares id "${parsed.data.id}"; the file must be named ${parsed.data.id}.json`,
      );
    }
    packs.set(parsed.data.id, parsed.data);
  }
  return packs;
}
