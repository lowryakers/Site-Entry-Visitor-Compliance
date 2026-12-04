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
