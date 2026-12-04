// The visit-specific rules the database enforces, beyond the generic invariants.
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant, type TenantTx } from '../../src/db/tenant.ts';
import { createOrg, runtimeDatabase, sqlstateOf } from '../support/db.ts';
import { FACTORIES } from '../support/factories.ts';

const CHECK_VIOLATION = '23514';

let db: Database;
let orgId: string;
const inOrg = <T>(work: (tx: TenantTx) => Promise<T>) => withTenant(db, orgId, work);

beforeAll(async () => {
  db = runtimeDatabase();
  orgId = await createOrg(db);
});
afterAll(async () => {
  await db.destroy();
});

async function revision(title: Record<string, string>, body: Record<string, string>) {
  return inOrg(async (tx) => {
    const a = await tx
      .insertInto('agreements')
      .values({ org_id: orgId, key: `a_${randomBytes(4).toString('hex')}` })
      .returning('id')
      .executeTakeFirstOrThrow();
    return tx
      .insertInto('agreement_revisions')
      .values({
        org_id: orgId,
        agreement_id: a.id,
        revision: 1,
        title: JSON.stringify(title),
        body: JSON.stringify(body),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
  });
}

async function openVisit(): Promise<string> {
  await inOrg((tx) => FACTORIES.visits(tx, orgId));
  const row = await inOrg((tx) =>
    tx
      .selectFrom('visits')
      .select('id')
      .where('signed_out_at', 'is', null)
      .orderBy('signed_in_at', 'desc')
      .executeTakeFirstOrThrow(),
  );
  return row.id;
}

describe('signatures', () => {
  it('record the hash of the exact words signed, computed by the database', async () => {
    const rev = await revision(
      { en: 'Rules', es: 'Reglas' },
      { en: 'Wear a hairnet.', es: 'Use redecilla.' },
    );
    const visitId = await openVisit();
    const sig = await inOrg((tx) =>
      tx
        .insertInto('signatures')
        .values({
          org_id: orgId,
          visit_id: visitId,
          agreement_revision_id: rev.id,
          language: 'es',
          content_sha256: 'f'.repeat(64),
          signed_name: 'Ana Ruiz',
          method: 'typed',
        })
        .returning('content_sha256')
        .executeTakeFirstOrThrow(),
    );
    const expected = createHash('sha256').update('Reglas\n\nUse redecilla.').digest('hex');
    expect(sig.content_sha256).toBe(expected);
  });

  it('cannot be made in a language the revision has no wording for', async () => {
    const rev = await revision({ en: 'Rules' }, { en: 'Wear a hairnet.' });
    const visitId = await openVisit();
    const code = await sqlstateOf(() =>
      inOrg((tx) =>
        tx
          .insertInto('signatures')
          .values({
            org_id: orgId,
            visit_id: visitId,
            agreement_revision_id: rev.id,
            language: 'es',
            signed_name: 'Ana Ruiz',
            method: 'typed',
          })
          .execute(),
      ),
    );
    expect(code).toBe('SEA03');
  });

  it('a drawn signature must carry its drawing, and a typed one must not', async () => {
    const rev = await revision({ en: 'Rules' }, { en: 'Wear a hairnet.' });
    const visitId = await openVisit();
    const code = await sqlstateOf(() =>
      inOrg((tx) =>
        tx
          .insertInto('signatures')
          .values({
            org_id: orgId,
            visit_id: visitId,
            agreement_revision_id: rev.id,
            language: 'en',
            signed_name: 'Ana Ruiz',
            method: 'drawn',
          })
          .execute(),
      ),
    );
    expect(code).toBe(CHECK_VIOLATION);
  });
});

describe('agreement wording', () => {
  it('must have English', async () => {
    expect(await sqlstateOf(() => revision({ es: 'Reglas' }, { es: 'Use redecilla.' }))).toBe(
      CHECK_VIOLATION,
    );
  });

  it('cannot have a Spanish title without Spanish wording', async () => {
    expect(
      await sqlstateOf(() => revision({ en: 'Rules', es: 'Reglas' }, { en: 'Wear a hairnet.' })),
    ).toBe(CHECK_VIOLATION);
  });

  it('rejects languages the product does not offer', async () => {
    expect(
      await sqlstateOf(() => revision({ en: 'Rules', fr: 'Règles' }, { en: 'x', fr: 'y' })),
    ).toBe(CHECK_VIOLATION);
  });
});

describe('visits', () => {
  it('can be closed once, and only the sign-out fields change', async () => {
    const id = await openVisit();
    await inOrg((tx) =>
      tx
        .updateTable('visits')
        .set({ signed_out_at: new Date(), signed_out_method: 'self' })
        .where('id', '=', id)
        .execute(),
    );
    const again = await sqlstateOf(() =>
      inOrg((tx) =>
        tx.updateTable('visits').set({ signed_out_method: 'host' }).where('id', '=', id).execute(),
      ),
    );
    expect(again).toBe('SEA02');
  });

  it('never change who signed in, when, or what they answered', async () => {
    const id = await openVisit();
    const code = await sqlstateOf(() =>
      inOrg((tx) =>
        tx
          .updateTable('visits')
          .set({ signed_in_at: new Date(0) })
          .where('id', '=', id)
          .execute(),
      ),
    );
    expect(code).toBe('SEA02');
    const answers = await sqlstateOf(() =>
      inOrg((tx) =>
        sql`UPDATE visits SET answers = '[{"key":"x"}]'::jsonb WHERE id = ${id}`.execute(tx),
      ),
    );
    expect(answers).toBe('SEA02');
  });

  it('record how they ended whenever they ended', async () => {
    const id = await openVisit();
    const code = await sqlstateOf(() =>
      inOrg((tx) =>
        tx.updateTable('visits').set({ signed_out_at: new Date() }).where('id', '=', id).execute(),
      ),
    );
    expect(code).toBe(CHECK_VIOLATION);
  });
});
