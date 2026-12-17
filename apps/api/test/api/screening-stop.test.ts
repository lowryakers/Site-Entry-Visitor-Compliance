// A stop answer ends the sign-in at the questions (decision 0091). The phone
// asks the site as the visitor continues from them: a stop is recorded and the
// host told exactly as a stop at sign-in, and nothing of the question or the
// answer is kept anywhere. Sign-in still checks the answers itself.
//
// Run for every visitor type, in every pack, with a question that can stop
// entry, so a pack added later is covered without anyone extending this.
import { randomUUID } from 'node:crypto';
import {
  EntryConfig,
  ScreeningResponse,
  shownQuestions,
  SignInResponse,
  type EntryVisitorType,
  type Pack,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { createCustomer, type CreatedCustomer } from '../../src/domain/setup.ts';
import { loadPacks } from '../../src/packs/catalog.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { answersFor, validSignIn } from '../support/sign-in.ts';

let db: Database;
let app: FastifyInstance;
beforeAll(async () => {
  db = runtimeDatabase();
  app = await buildServer({ db, logLevel: 'silent' });
});
afterAll(async () => {
  await app.close();
  await db.destroy();
});

let ip = 0;
const nextIp = () => `10.91.${Math.floor(++ip / 250)}.${ip % 250}`;

const post = (c: CreatedCustomer, path: string, payload: object) =>
  app.inject({
    method: 'POST',
    url: `/api/entry/${c.entryToken}/${path}`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload,
  });

const config = async (c: CreatedCustomer) =>
  EntryConfig.parse(
    (
      await app.inject({
        method: 'GET',
        url: `/api/entry/${c.entryToken}`,
        remoteAddress: nextIp(),
      })
    ).json(),
  );

type Q = EntryVisitorType['questions'][number];
const canStop = (q: Q): q is Extract<Q, { type: 'yes_no' }> & { allowedAnswer: 'yes' | 'no' } =>
  q.type === 'yes_no' && q.allowedAnswer !== undefined;

/** Valid answers, but the first question that can stop entry answered so it does. */
function stopAnswers(type: EntryVisitorType): { answers: Record<string, string>; stopped: Q } {
  const answers = answersFor(type);
  const stopped = shownQuestions(type.questions, answers).find(canStop);
  if (!stopped || !canStop(stopped)) throw new Error(`${type.key} has no stopping question`);
  answers[stopped.key] = stopped.allowedAnswer === 'yes' ? 'no' : 'yes';
  // Only what is still asked after the change.
  const shown = new Set(shownQuestions(type.questions, answers).map((q) => q.key));
  return {
    answers: Object.fromEntries(Object.entries(answers).filter(([k]) => shown.has(k))),
    stopped,
  };
}

/** Every row of the site, as text: what a request added is what is new after it. */
async function everyRow(orgId: string): Promise<Set<string>> {
  return withTenant(db, orgId, async (tx) => {
    const tables = await sql<{ name: string }>`
      SELECT table_name AS name FROM information_schema.tables
      WHERE table_schema = 'public' AND table_type = 'BASE TABLE'`.execute(tx);
    const rows = new Set<string>();
    for (const { name } of tables.rows) {
      const r = await sql<{
        row: unknown;
      }>`SELECT to_jsonb(t) AS row FROM ${sql.table(name)} t`.execute(tx);
      for (const { row } of r.rows) rows.add(`${name} ${JSON.stringify(row)}`);
    }
    return rows;
  });
}
const added = (before: Set<string>, after: Set<string>) => [...after].filter((r) => !before.has(r));

const packs = [...loadPacks().values()];

describe('a stop answer at the questions', () => {
  // createCustomer sets up a pack's full content: every question it has.
  for (const pack of packs) {
    it(`${pack.id}: each type with a stopping question stops there, keeps only "stopped", tells the host`, async () => {
      const c = await createCustomer(db, {
        organizationName: `Stop ${pack.id}`,
        locationName: 'Plant 1',
        timezone: 'America/Denver',
        pack,
      });
      const site = await config(c);
      const host = site.site.hosts[0];
      const types = site.visitorTypes.filter((t) =>
        shownQuestions(t.questions, answersFor(t)).some(canStop),
      );
      // A pack that has a stopping question is never passed over by this test.
      if (JSON.stringify(pack).includes('allowedAnswer')) expect(types.length).toBeGreaterThan(0);
      for (const type of types) {
        const { answers, stopped } = stopAnswers(type);
        const person = { firstName: 'Ana', lastName: 'Ruiz', phone: '435 851 0275' };
        const before = await everyRow(c.orgId);
        const res = await post(c, 'screening', {
          visitorTypeId: type.id,
          language: 'es',
          person,
          ...(host ? { hostId: host.id } : {}),
          answers,
        });
        expect(res.statusCode, res.body).toBe(200);
        const body = ScreeningResponse.parse(res.json());
        expect(body.outcome).toBe('blocked');
        // Never which question or answer: the response is the outcome and the message only.
        expect(Object.keys(res.json<object>()).sort()).toEqual(['message', 'outcome']);

        const rows = added(before, await everyRow(c.orgId));
        // One refusal in the activity log, and (with a host) one notice: nothing else.
        expect(rows.filter((r) => r.startsWith('audit_log '))).toHaveLength(1);
        expect(rows.filter((r) => !/^(audit_log|outbound_emails) /.test(r))).toEqual([]);
        if (host) {
          const emails = rows.filter((r) => r.startsWith('outbound_emails '));
          expect(emails).toHaveLength(1);
          expect(emails[0]).toContain('visitor_stopped');
        }
        const [audit] = await withTenant(db, c.orgId, (tx) =>
          tx
            .selectFrom('audit_log')
            .select(['action', 'data'])
            .where('action', '=', 'visit.blocked')
            .orderBy('occurred_at', 'desc')
            .limit(1)
            .execute(),
        );
        expect(audit?.action).toBe('visit.blocked');
        expect(Object.keys(audit?.data as object).sort()).toEqual([
          'email',
          'entryPointId',
          'name',
        ]);
        // Nothing written names the question, in either language.
        for (const r of rows) {
          expect(r).not.toContain(`"${stopped.key}"`);
          expect(r).not.toContain(stopped.label.en);
          if (stopped.label.es) expect(r).not.toContain(stopped.label.es);
        }
      }
    });
  }

  it('a passing answer writes nothing, and sign-in still blocks a stop answer sent straight to it', async () => {
    const pack = packs.find((p) => p.id === 'starter') ?? packs[0];
    if (!pack) throw new Error('no packs');
    const c = await createCustomer(db, {
      organizationName: 'Stop direct',
      locationName: 'Plant 1',
      timezone: 'America/Denver',
      pack,
    });
    const site = await config(c);
    const type = site.visitorTypes.find((t) => t.questions.some(canStop));
    if (!type) throw new Error('starter has no stopping question');
    const signIn = validSignIn(type, 'en');

    const before = await everyRow(c.orgId);
    const passed = await post(c, 'screening', {
      visitorTypeId: type.id,
      language: 'en',
      person: signIn.person,
      answers: signIn.answers,
    });
    expect(ScreeningResponse.parse(passed.json())).toEqual({ outcome: 'passed' });
    expect(added(before, await everyRow(c.orgId))).toEqual([]);

    // A phone that skips the check: sign-in stops it itself, and keeps no answer.
    const { answers, stopped } = stopAnswers(type);
    const direct = await post(c, 'visits', { ...signIn, answers });
    const body = SignInResponse.parse(direct.json());
    expect(body.outcome).toBe('blocked');
    const [visits, audit] = await withTenant(db, c.orgId, async (tx) => [
      await tx.selectFrom('visits').select('id').execute(),
      await tx
        .selectFrom('audit_log')
        .select('data')
        .where('action', '=', 'visit.blocked')
        .execute(),
    ]);
    expect(visits).toEqual([]);
    expect(audit).toHaveLength(1);
    expect(JSON.stringify(audit)).not.toContain(stopped.key);
  });

  it('is refused for a type that is not offered, and for an unknown question', async () => {
    const c = await createCustomer(db, {
      organizationName: 'Stop refused',
      locationName: 'Plant 1',
      timezone: 'America/Denver',
      pack: packs.find((p) => p.id === 'starter') ?? (packs[0] as Pack),
    });
    const type = (await config(c)).visitorTypes[0] as EntryVisitorType;
    const person = { firstName: 'Ana', lastName: 'Ruiz', phone: '435 851 0275' };
    expect(
      (
        await post(c, 'screening', {
          visitorTypeId: randomUUID(),
          language: 'en',
          person,
          answers: {},
        })
      ).statusCode,
    ).toBe(400);
    expect(
      (
        await post(c, 'screening', {
          visitorTypeId: type.id,
          language: 'en',
          person,
          answers: { nope: 'yes' },
        })
      ).statusCode,
    ).toBe(400);
  });
});
