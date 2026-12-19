// AI reading never runs at the demo site (decisions 0049 and 0108): nothing is
// sent and nothing is recorded. Its own database, so the one demo site is this
// file's alone (other files wipe and rebuild it on the shared database).
import { afterAll, beforeAll, expect, it } from 'vitest';
import { AI_CAP_DEFAULTS } from '../../src/ai/caps.ts';
import { AI_FILE_IS_DATA, fakeAiReader } from '../../src/ai/reader.ts';
import { createAiService } from '../../src/ai/service.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { ensureDemoSite } from '../../src/domain/demo.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { runtimeDatabase } from '../support/db.ts';
import { isolatedDatabase } from '../support/isolated.ts';

isolatedDatabase('ai_reading_demo');

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
});

it('never sends anything at the demo site, and records nothing', async () => {
  const { orgId } = await ensureDemoSite(db, loadPacks());
  const locationId = await withTenant(db, orgId, async (tx) => {
    const row = await tx.selectFrom('locations').select('id').executeTakeFirstOrThrow();
    return row.id;
  });
  const reader = fakeAiReader(() => '{"insurer": "Made-up Mutual"}');
  const ai = createAiService({ reader, caps: AI_CAP_DEFAULTS, timeoutMs: 5_000 });
  const result = await ai.read(db, {
    orgId,
    locationId,
    feature: 'coi_reading',
    file: Buffer.from('%PDF-1.7 made up'),
    system: `Read it. ${AI_FILE_IS_DATA}`,
    instruction: 'Reply with JSON only.',
    maxTokens: 1000,
    parse: (text) => text,
  });
  expect(result).toEqual({ status: 'manual' });
  expect(reader.calls).toEqual([]);
  const rows = await withTenant(db, orgId, (tx) => tx.selectFrom('ai_usage').selectAll().execute());
  expect(rows).toEqual([]);
});
