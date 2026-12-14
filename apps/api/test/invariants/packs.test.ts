// INVARIANT: every pack in packs/ is valid, fully bilingual, and sets up a
// working customer. A new pack file is covered here, and by the sign-in suite,
// with no test written for it.
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pack, Questions } from '@app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { canonical } from '../../src/domain/pack-updates.ts';
import { createCustomer } from '../../src/domain/setup.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { runtimeDatabase } from '../support/db.ts';
import { first } from '../support/sign-in.ts';

const packs = [...loadPacks().values()];

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
});

it('there is at least one pack', () => {
  expect(packs.length).toBeGreaterThan(0);
});

// A site is offered "Pack update available" when its pack's version goes up
// (decision 0072), so a version must name one content. The lock holds each
// pack's version and a hash of what reaches a site (its agreements and visitor
// types). Changing that content without raising the version fails here, and so
// does a new pack, or a new version, until the lock says so: one line, which
// the failure prints.
const LOCK_FILE = new URL('./pack-versions.json', import.meta.url);
const lock = JSON.parse(readFileSync(LOCK_FILE, 'utf8')) as Record<
  string,
  { version: number; sha256: string }
>;
const contentSha256 = (pack: Pack) =>
  createHash('sha256')
    .update(canonical({ agreements: pack.agreements, visitorTypes: pack.visitorTypes }))
    .digest('hex');

describe.each(packs.map((p) => [p.id, p] as const))('pack %s version', (id, pack) => {
  it('names exactly one content: changed content means a new version, in the lock', () => {
    const sha256 = contentSha256(pack);
    const locked = lock[id];
    const line = JSON.stringify({ [id]: { version: pack.version, sha256 } });
    expect(locked, `add to test/invariants/pack-versions.json: ${line}`).toBeDefined();
    if (!locked) return;
    if (locked.version === pack.version) {
      expect(
        sha256,
        `packs/${id}.json changed without a new version: raise "version" to ${pack.version + 1}, then put ${line.replace(`"version":${pack.version}`, `"version":${pack.version + 1}`)} in the lock`,
      ).toBe(locked.sha256);
    } else {
      expect(
        pack.version,
        `a pack's version goes up one at a time (lock has ${locked.version})`,
      ).toBe(locked.version + 1);
      expect.fail(`packs/${id}.json is at a new version: put ${line} in pack-versions.json`);
    }
  });
});

it('the lock lists no pack that is gone', () => {
  expect(Object.keys(lock).sort()).toEqual(packs.map((p) => p.id).sort());
});

describe.each(packs.map((p) => [p.id, p] as const))('pack %s', (_id, pack) => {
  it('sets up a customer with every visitor type, question and agreement', async () => {
    const { orgId } = await createCustomer(db, {
      organizationName: 'Pack Test Co',
      locationName: 'Plant 1',
      timezone: 'America/Chicago',
      pack,
    });
    const stored = await withTenant(db, orgId, async (tx) => ({
      types: await tx
        .selectFrom('visitor_types')
        .select(['key', 'questions'])
        .orderBy('sort_order')
        .execute(),
      links: await tx.selectFrom('visitor_type_agreements').select('visitor_type_id').execute(),
      revisions: await tx.selectFrom('agreement_revisions').select('revision').execute(),
    }));
    expect(stored.types.map((t) => t.key)).toEqual(pack.visitorTypes.map((t) => t.key));
    for (const t of stored.types)
      expect(Questions.safeParse(t.questions).success, t.key).toBe(true);
    expect(stored.links).toHaveLength(
      pack.visitorTypes.reduce((n, t) => n + t.agreements.length, 0),
    );
    expect(stored.revisions).toHaveLength(pack.agreements.length);
  });

  // Names and descriptions are read by customers at sign-up (decision 0032).
  // The cap is the warehouse pack's Spanish name, the longest today ("Almacén,
  // operador logístico (3PL) o planta de manufactura", 57). Names this long wrap
  // on a 320px phone, which is fine (rows wrap, never overflow; the sign-up
  // browser test checks it); 0032's 42-character guide is a target, not a cap.
  it('speaks to customers: no development wording, and a name that fits a phone row', () => {
    const internal =
      /\b(development|tests?|testing|staging)\b|\bdesarrollo\b|\bpruebas?\b|no se ofrece|not offered/i;
    for (const text of [pack.name.en, pack.name.es, pack.description.en, pack.description.es])
      expect(text).not.toMatch(internal);
    expect(pack.name.en.length, pack.name.en).toBeLessThanOrEqual(60);
    expect(pack.name.es.length, pack.name.es).toBeLessThanOrEqual(60);
  });
});

describe('the pack schema refuses', () => {
  const base = packs[0];
  if (!base) throw new Error('no packs');
  const broken = (change: (p: Record<string, unknown>) => void) => {
    const copy = structuredClone(base) as unknown as Record<string, unknown>;
    change(copy);
    return Pack.safeParse(copy).success;
  };
  const types = (p: Record<string, unknown>) => p.visitorTypes as Record<string, unknown>[];

  it('content missing its Spanish', () => {
    expect(
      broken((p) => ((p.name as Record<string, string>).es = undefined as unknown as string)),
    ).toBe(false);
  });
  it('a visitor type using an agreement the pack does not define', () => {
    expect(broken((p) => (first(types(p)).agreements = ['nonexistent']))).toBe(false);
  });
  it('two visitor types with the same key', () => {
    expect(broken((p) => (p.visitorTypes = [types(p)[0], types(p)[0]]))).toBe(false);
  });
  const agreements = (p: Record<string, unknown>) => p.agreements as Record<string, unknown>[];
  it('a reuse rule on an agreement visitors do not sign', () => {
    expect(
      broken((p) =>
        Object.assign(first(agreements(p)), { requireSignature: false, reuse: 'until_changed' }),
      ),
    ).toBe(false);
  });
  it('"every N months" without N, or N with another rule', () => {
    expect(broken((p) => Object.assign(first(agreements(p)), { reuse: 'months' }))).toBe(false);
    expect(
      broken((p) =>
        Object.assign(first(agreements(p)), { reuse: 'until_changed', reuseMonths: 6 }),
      ),
    ).toBe(false);
    expect(
      broken((p) => Object.assign(first(agreements(p)), { reuse: 'months', reuseMonths: 25 })),
    ).toBe(false);
  });
  it('a screening question with no message for the visitor', () => {
    expect(
      broken(
        (p) =>
          (first(types(p)).questions = [
            {
              key: 'sick',
              type: 'yes_no',
              label: { en: 'Sick?', es: '¿Enfermo?' },
              allowedAnswer: 'no',
            },
          ]),
      ),
    ).toBe(false);
  });
});
