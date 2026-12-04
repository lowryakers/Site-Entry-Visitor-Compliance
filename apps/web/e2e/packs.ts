// The industry packs, read from the same files the API loads, so the browser
// suite covers every pack without naming any.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Pack } from '@app/shared';
import { en } from '../src/i18n/en.ts';
import { es } from '../src/i18n/es.ts';
import { staffEn } from '../src/i18n/staff-en.ts';
import { staffEs } from '../src/i18n/staff-es.ts';

const dir = fileURLToPath(new URL('../../../packs/', import.meta.url));

export const PACKS: Pack[] = readdirSync(dir)
  .filter((f) => f.endsWith('.json'))
  .sort()
  .map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as Pack);

export const entryUrl = (packId: string) => `/e/e2e_${packId}_entry_token`;

/** Every UI string the tests click or read, visitor and staff, per language. */
export const CATALOG = { en: { ...en, ...staffEn }, es: { ...es, ...staffEs } } as const;
