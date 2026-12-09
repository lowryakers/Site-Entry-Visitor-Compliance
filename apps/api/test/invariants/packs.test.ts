// INVARIANT: every pack in packs/ is valid, fully bilingual, and sets up a
// working customer. A new pack file is covered here, and by the sign-in suite,
// with no test written for it.
import { Pack, Questions } from '@app/shared';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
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
