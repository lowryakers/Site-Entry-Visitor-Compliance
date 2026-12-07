// Evacuation roll call (decision 0018): a snapshot of who is on site, marked
// off person by person, by any number of staff at once. Marks are idempotent,
// so a phone that lost signal can resend them in any order.
import type { LocalizedText, RollCall, RollCallSummary } from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { HttpError, notFound } from '../http/http-error.ts';

type Actor = { orgId: string; userId: string };

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'roll_call',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

export async function readRollCall(tx: TenantTx, id: string): Promise<RollCall> {
  const head = await tx
    .selectFrom('roll_calls as r')
    .innerJoin('users as s', 's.id', 'r.started_by')
    .leftJoin('users as f', 'f.id', 'r.finished_by')
    .select([
      'r.id',
      'r.started_at',
      's.name as started_by',
      'r.finished_at',
      'f.name as finished_by',
    ])
    .where('r.id', '=', id)
    .executeTakeFirst();
  if (!head) throw notFound('Roll call not found');
  const people = await tx
    .selectFrom('roll_call_people as rp')
    .innerJoin('visits as v', 'v.id', 'rp.visit_id')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .leftJoin('users as u', 'u.id', 'rp.accounted_by')
    .select([
      'rp.visit_id',
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
      'rp.accounted_at',
      'u.name as accounted_by',
    ])
    .where('rp.roll_call_id', '=', id)
    .orderBy(sql`lower(p.last_name)`)
    .orderBy(sql`lower(p.first_name)`)
    .execute();
  return {
    id: head.id,
    startedAt: head.started_at.toISOString(),
    startedBy: head.started_by,
    finishedAt: head.finished_at?.toISOString() ?? null,
    finishedBy: head.finished_by,
    people: people.map((p) => ({
      visitId: p.visit_id,
      visitorName: `${p.first_name} ${p.last_name}`,
      company: p.company,
      visitorTypeName: p.type_name as LocalizedText,
      accountedAt: p.accounted_at?.toISOString() ?? null,
      accountedBy: p.accounted_by,
    })),
  };
}

export async function currentRollCall(tx: TenantTx): Promise<RollCall | null> {
  const open = await tx
    .selectFrom('roll_calls')
    .select('id')
    .where('finished_at', 'is', null)
    .executeTakeFirst();
  return open ? readRollCall(tx, open.id) : null;
}

/**
 * Starts a roll call of everyone on site now, or joins the one already running:
 * a second warden's phone must not start a second list.
 */
export async function startRollCall(tx: TenantTx, actor: Actor): Promise<RollCall> {
  const running = await currentRollCall(tx);
  if (running) return running;
  const created = await tx
    .insertInto('roll_calls')
    .values({ org_id: actor.orgId, started_by: actor.userId })
    .onConflict((oc) => oc.doNothing())
    .returning('id')
    .executeTakeFirst();
  // Another phone started one at the same moment: join it.
  if (!created) {
    const joined = await currentRollCall(tx);
    if (!joined) throw new Error('roll call vanished');
    return joined;
  }
  await sql`
    INSERT INTO roll_call_people (org_id, roll_call_id, visit_id)
    SELECT org_id, ${created.id}::uuid, id FROM visits WHERE signed_out_at IS NULL`.execute(tx);
  const total = await tx
    .selectFrom('roll_call_people')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('roll_call_id', '=', created.id)
    .executeTakeFirstOrThrow();
  await audit(tx, actor, 'roll_call.started', created.id, { total: total.n });
  return readRollCall(tx, created.id);
}

const closed = () => new HttpError(409, 'invalid_request', 'This roll call has finished');

export async function markPerson(
  tx: TenantTx,
  actor: Actor,
  id: string,
  mark: { visitId: string; accounted: boolean },
): Promise<RollCall> {
  const call = await tx
    .selectFrom('roll_calls')
    .select('finished_at')
    .where('id', '=', id)
    .executeTakeFirst();
  if (!call) throw notFound('Roll call not found');
  if (call.finished_at) throw closed();
  const updated = await tx
    .updateTable('roll_call_people')
    .set(
      mark.accounted
        ? // The first mark stands; a repeat from a reconnecting phone changes nothing.
          {
            accounted_at: sql`coalesce(accounted_at, now())`,
            accounted_by: sql`coalesce(accounted_by, ${actor.userId}::uuid)`,
          }
        : { accounted_at: null, accounted_by: null },
    )
    .where('roll_call_id', '=', id)
    .where('visit_id', '=', mark.visitId)
    .returning('visit_id')
    .executeTakeFirst();
  if (!updated) throw notFound('That person is not on this roll call');
  return readRollCall(tx, id);
}

export async function finishRollCall(tx: TenantTx, actor: Actor, id: string): Promise<RollCall> {
  const done = await tx
    .updateTable('roll_calls')
    // The database's clock, like started_at: never the app server's, which can differ.
    .set({ finished_at: sql`now()`, finished_by: actor.userId })
    .where('id', '=', id)
    .where('finished_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (!done) {
    // Finished already (by another phone) or not found.
    return readRollCall(tx, id);
  }
  const call = await readRollCall(tx, id);
  await audit(tx, actor, 'roll_call.finished', id, {
    total: call.people.length,
    accounted: call.people.filter((p) => p.accountedAt).length,
  });
  return call;
}

export async function rollCallHistory(tx: TenantTx): Promise<RollCallSummary[]> {
  const rows = await tx
    .selectFrom('roll_calls as r')
    .innerJoin('users as s', 's.id', 'r.started_by')
    .select([
      'r.id',
      'r.started_at',
      's.name as started_by',
      'r.finished_at',
      sql<number>`(SELECT count(*)::int FROM roll_call_people rp WHERE rp.roll_call_id = r.id)`.as(
        'total',
      ),
      sql<number>`(SELECT count(*)::int FROM roll_call_people rp WHERE rp.roll_call_id = r.id AND rp.accounted_at IS NOT NULL)`.as(
        'accounted',
      ),
    ])
    .orderBy('r.started_at', 'desc')
    .limit(50)
    .execute();
  return rows.map((r) => ({
    id: r.id,
    startedAt: r.started_at.toISOString(),
    startedBy: r.started_by,
    finishedAt: r.finished_at?.toISOString() ?? null,
    total: r.total,
    accounted: r.accounted,
  }));
}
