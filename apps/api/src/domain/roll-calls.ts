// Evacuation roll call (decision 0018): a snapshot of who is on site, marked
// off person by person, by any number of staff at once. Marks are idempotent,
// so a phone that lost signal can resend them in any order. A phone with no
// signal can start one too (decision 0069): it makes the id and the start time,
// and the list is built from who was signed in at that time.
import type { LocalizedText, RollCall, RollCallStart, RollCallSummary } from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';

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

/**
 * The roll call an id stands for: itself, or the one it joined (decision 0069),
 * so a phone still holding the id it started with reaches the shared list.
 */
async function resolve(tx: TenantTx, id: string): Promise<string | null> {
  const row = await tx
    .selectFrom('roll_calls')
    .select(sql<string>`coalesce(merged_into, id)`.as('id'))
    .where('id', '=', id)
    .executeTakeFirst();
  return row?.id ?? null;
}

export async function readRollCall(tx: TenantTx, requested: string): Promise<RollCall> {
  const id = await resolve(tx, requested);
  if (!id) throw notFound('Roll call not found');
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
    .where('merged_into', 'is', null)
    .executeTakeFirst();
  return open ? readRollCall(tx, open.id) : null;
}

/** How far a phone's clock may run ahead of the server's: a start "in the future" within it is now. */
export const START_CLOCK_SLACK_MS = 2 * 60_000;
/** How long ago a start sent from a phone may be: one shift. Older is refused (decision 0069). */
export const START_MAX_AGE_MS = 12 * 3_600_000;

/** Everyone signed in at that moment: in by then, and not yet out. */
const signedInAt = (at: Date) => sql<boolean>`
  signed_in_at <= ${at}::timestamptz
  AND (signed_out_at IS NULL OR signed_out_at > ${at}::timestamptz)`;

/**
 * Starts a roll call of everyone on site, or joins the one already running:
 * a second warden's phone must not start a second list.
 *
 * With an id from the phone, a start received twice is one roll call. With a
 * start time (a phone that had no signal), the list is who was signed in at
 * that time, and if another roll call is running the two join into whichever
 * began earlier (decision 0069).
 */
export async function startRollCall(
  tx: TenantTx,
  actor: Actor,
  request: RollCallStart = {},
): Promise<RollCall> {
  // One start at a time per site: two phones back from no signal at the same
  // moment must not each decide they are first.
  await sql`SELECT pg_advisory_xact_lock(hashtextextended('roll_call:' || ${actor.orgId}, 0))`.execute(
    tx,
  );
  if (request.id) {
    const known = await resolve(tx, request.id);
    if (known) return readRollCall(tx, known);
  }

  const { now } = await sql<{ now: Date }>`SELECT now() AS now`
    .execute(tx)
    .then((r) => r.rows[0] ?? { now: new Date() });
  let at = now;
  if (request.startedAt) {
    const claimed = new Date(request.startedAt);
    if (claimed.getTime() > now.getTime() + START_CLOCK_SLACK_MS)
      throw badRequest('That start time is in the future. Check the clock on this phone.');
    if (claimed.getTime() < now.getTime() - START_MAX_AGE_MS)
      throw badRequest('That roll call was started more than 12 hours ago.');
    // A phone a little ahead of the server starts now: never after the finish.
    if (claimed < now) at = claimed;
  }
  const offline = Boolean(request.startedAt);

  const running = await tx
    .selectFrom('roll_calls')
    .select(['id', 'started_at'])
    .where('finished_at', 'is', null)
    .where('merged_into', 'is', null)
    .executeTakeFirst();

  // The id is the phone's: unique across every site, so one already taken
  // elsewhere (never by chance; a random id) is refused rather than shared.
  const taken = () => new HttpError(409, 'invalid_request', 'That roll call id is taken');

  if (running && running.started_at <= at) {
    // Another warden's began first: this one joins it. Its own start is kept
    // as a record (who, when), with no list of its own: its people move over.
    if (request.id) {
      const kept = await tx
        .insertInto('roll_calls')
        .values({
          id: request.id,
          org_id: actor.orgId,
          started_at: at,
          started_by: actor.userId,
          merged_into: running.id,
        })
        .onConflict((oc) => oc.column('id').doNothing())
        .returning('id')
        .executeTakeFirst();
      if (!kept) throw taken();
      await audit(tx, actor, 'roll_call.joined', request.id, { into: running.id, offline });
    }
    // A phone with no signal already had its own list in hand, and its warden
    // may be looking for someone on it: who was signed in at its start joins
    // the list. An online phone had no list of its own, so nobody is added
    // (decision 0018: who arrived after the alarm is not on it).
    if (offline) {
      await sql`
        INSERT INTO roll_call_people (org_id, roll_call_id, visit_id)
        SELECT org_id, ${running.id}::uuid, id FROM visits WHERE ${signedInAt(at)}
        ON CONFLICT (roll_call_id, visit_id) DO NOTHING`.execute(tx);
    }
    return readRollCall(tx, running.id);
  }

  // This one is first: a new roll call. A running one that began later joins
  // into it, bringing its list (someone a warden is already looking for never
  // drops off a screen) and its marks. Written pointing at the running one, so
  // two are never open at once, then turned around.
  const created = await tx
    .insertInto('roll_calls')
    .values({
      ...(request.id ? { id: request.id } : {}),
      org_id: actor.orgId,
      started_at: at,
      started_by: actor.userId,
      merged_into: running?.id ?? null,
    })
    .onConflict((oc) => oc.column('id').doNothing())
    .returning('id')
    .executeTakeFirst();
  if (!created) throw taken();
  const id = created.id;
  if (running) {
    await tx
      .updateTable('roll_calls')
      .set({ merged_into: id })
      .where('id', '!=', id)
      .where((w) => w.or([w('id', '=', running.id), w('merged_into', '=', running.id)]))
      .execute();
    await tx.updateTable('roll_calls').set({ merged_into: null }).where('id', '=', id).execute();
  }
  await sql`
    INSERT INTO roll_call_people (org_id, roll_call_id, visit_id)
    SELECT org_id, ${id}::uuid, id FROM visits WHERE ${signedInAt(at)}`.execute(tx);
  if (running) {
    await sql`
      INSERT INTO roll_call_people (org_id, roll_call_id, visit_id, accounted_at, accounted_by)
      SELECT org_id, ${id}::uuid, visit_id, accounted_at, accounted_by
        FROM roll_call_people WHERE roll_call_id = ${running.id}::uuid
      ON CONFLICT (roll_call_id, visit_id) DO UPDATE
        SET accounted_at = excluded.accounted_at, accounted_by = excluded.accounted_by`.execute(tx);
    await tx.deleteFrom('roll_call_people').where('roll_call_id', '=', running.id).execute();
    await audit(tx, actor, 'roll_call.joined', running.id, { into: id, offline: false });
  }
  const total = await tx
    .selectFrom('roll_call_people')
    .select(sql<number>`count(*)::int`.as('n'))
    .where('roll_call_id', '=', id)
    .executeTakeFirstOrThrow();
  await audit(tx, actor, 'roll_call.started', id, { total: total.n, offline });
  return readRollCall(tx, id);
}

const closed = () => new HttpError(409, 'invalid_request', 'This roll call has finished');

export async function markPerson(
  tx: TenantTx,
  actor: Actor,
  requested: string,
  mark: { visitId: string; accounted: boolean },
): Promise<RollCall> {
  // Marks sent to the id a phone started with land on the roll call it joined.
  const id = await resolve(tx, requested);
  if (!id) throw notFound('Roll call not found');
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

export async function finishRollCall(
  tx: TenantTx,
  actor: Actor,
  requested: string,
): Promise<RollCall> {
  const id = await resolve(tx, requested);
  if (!id) throw notFound('Roll call not found');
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
    // A start that joined another roll call is not a roll call of its own.
    .where('r.merged_into', 'is', null)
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
