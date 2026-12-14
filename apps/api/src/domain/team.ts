// The people who can sign in to a site's own screens (decision 0022): invited
// by email, each an owner, admin or staff member.
//
// - Owners and admins manage the team; only an owner can make, change or
//   remove an owner, so an admin can never lock the owner out.
// - Nobody changes their own role or removes themselves: a site always keeps
//   someone who can manage it.
// - Removing someone ends their sessions at once and keeps their name on the
//   records they made.
// - An owner can invite Entrisa as a helper (decision 0074): always the address
//   in code (COMPANY.email), always an admin, for HELPER_DAYS. It ends by
//   itself: the session lookup refuses it after that, and a job removes it.
import {
  HELPER_DAYS,
  type Language,
  type PeopleList,
  type Role,
  type TeamMember,
} from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { INVITE_LINK_DAYS, queueLoginLink } from './accounts.ts';
import { applyPeopleList } from './people-list.ts';

/** Who "Entrisa" is when an owner asks for help. Fixed here; an owner cannot point it elsewhere. */
export const HELPER_EMAIL = COMPANY.email;
const HELPER_NAME = COMPANY.product;

type Actor = { orgId: string; userId: string };

const forbidden = (message: string) => new HttpError(403, 'forbidden', message);

async function audit(tx: TenantTx, actor: Actor, action: string, id: string, data: object) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'user',
      subject_id: id,
      data: JSON.stringify(data),
    })
    .execute();
}

async function me(tx: TenantTx, actor: Actor) {
  return tx
    .selectFrom('users')
    .select(['name', 'role'])
    .where('id', '=', actor.userId)
    .executeTakeFirstOrThrow();
}

export async function listTeam(tx: TenantTx, actor: Actor): Promise<TeamMember[]> {
  const rows = await tx
    .selectFrom('users as u')
    .select([
      'u.id',
      'u.name',
      'u.email',
      'u.role',
      'u.helper_until',
      sql<boolean>`NOT EXISTS (SELECT 1 FROM sessions s WHERE s.user_id = u.id)`.as('invited'),
    ])
    .where('u.deactivated_at', 'is', null)
    .orderBy(sql`CASE u.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END`)
    .orderBy('u.name')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    email: r.email,
    role: r.role as Role,
    invited: r.invited,
    you: r.id === actor.userId,
    helperUntil: r.helper_until ? new Date(r.helper_until).toISOString() : null,
  }));
}

export async function invite(
  tx: TenantTx,
  ctx: { publicUrl: string },
  actor: Actor,
  input: { name: string; email: string; role: Role; language: Language },
): Promise<void> {
  const inviter = await me(tx, actor);
  if (input.role === 'owner' && inviter.role !== 'owner')
    throw forbidden('Only an owner can invite another owner');
  // Entrisa joins only as the helper, whose access ends by itself.
  if (input.email.toLowerCase() === HELPER_EMAIL)
    throw badRequest('To have Entrisa help, use “Invite Entrisa as helper”');
  const existing = await tx
    .selectFrom('users')
    .select(['id', 'deactivated_at'])
    .where('email', '=', input.email)
    .executeTakeFirst();
  if (existing && !existing.deactivated_at) throw badRequest('That person is already on the team');

  // Someone removed earlier comes back as the same user, so their old records stay theirs.
  const userId = existing
    ? (
        await tx
          .updateTable('users')
          .set({ name: input.name, role: input.role, deactivated_at: null })
          .where('id', '=', existing.id)
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id
    : (
        await tx
          .insertInto('users')
          .values({ org_id: actor.orgId, email: input.email, name: input.name, role: input.role })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;

  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  await queueLoginLink(
    tx,
    ctx,
    {
      orgId: actor.orgId,
      userId,
      email: input.email,
      name: input.name,
      organizationName: org.name,
    },
    'invite_link',
    input.language,
    { validMinutes: INVITE_LINK_DAYS * 24 * 60, invitedBy: inviter.name },
  );
  await audit(tx, actor, 'user.invited', userId, { email: input.email, role: input.role });
}

async function target(tx: TenantTx, actor: Actor, id: string) {
  if (id === actor.userId) throw badRequest('You cannot change your own access');
  const user = await tx
    .selectFrom('users')
    .select(['id', 'role', 'helper_until'])
    .where('id', '=', id)
    .where('deactivated_at', 'is', null)
    .executeTakeFirst();
  if (!user) throw notFound('Not on the team');
  return user;
}

export async function changeRole(
  tx: TenantTx,
  actor: Actor,
  id: string,
  role: Role,
): Promise<void> {
  const [mine, user] = [await me(tx, actor), await target(tx, actor, id)];
  if ((user.role === 'owner' || role === 'owner') && mine.role !== 'owner')
    throw forbidden('Only an owner can change an owner, or make someone one');
  if (user.helper_until) throw badRequest('The helper’s access cannot change. Remove it instead.');
  await tx.updateTable('users').set({ role }).where('id', '=', id).execute();
  await audit(tx, actor, 'user.role_changed', id, { from: user.role, to: role });
}

export async function removeMember(tx: TenantTx, actor: Actor, id: string): Promise<void> {
  const [mine, user] = [await me(tx, actor), await target(tx, actor, id)];
  if (user.role === 'owner' && mine.role !== 'owner')
    throw forbidden('Only an owner can remove an owner');
  await tx.updateTable('users').set({ deactivated_at: new Date() }).where('id', '=', id).execute();
  // Signed out everywhere, now; unused sign-in links stop working too.
  await tx
    .updateTable('sessions')
    .set({ revoked_at: new Date() })
    .where('user_id', '=', id)
    .where('revoked_at', 'is', null)
    .execute();
  await audit(tx, actor, 'user.removed', id, { role: user.role });
}

/**
 * Adds team members from a list (decision 0074): each good row is invited as
 * staff, exactly as one typed in would be, with its own email and its own
 * audit entry. An owner or admin changes roles afterwards.
 */
export async function inviteList(
  tx: TenantTx,
  ctx: { publicUrl: string },
  actor: Actor,
  request: { csv: string; language: Language; add: boolean },
): Promise<PeopleList> {
  return applyPeopleList(request.csv, {
    add: request.add,
    defaultLanguage: request.language,
    taken: async (emails) => {
      if (!emails.length) return new Set();
      const rows = await tx
        .selectFrom('users')
        .select('email')
        .where('deactivated_at', 'is', null)
        .where('email', 'in', emails)
        .execute();
      // Entrisa joins only as the helper.
      return new Set([...rows.map((r) => r.email.toLowerCase()), HELPER_EMAIL]);
    },
    addOne: (person) => invite(tx, ctx, actor, { ...person, role: 'staff' }),
  });
}

/**
 * An owner invites Entrisa to help for HELPER_DAYS (decision 0074). The
 * invitation goes to HELPER_EMAIL, never anywhere else. Entrisa joins as an
 * admin; what it changes is recorded as 'support' in the audit log (a trigger
 * on audit_log, migration 0034). Asking again once it has ended starts a new
 * period; while one runs, it is refused.
 */
export async function inviteHelper(
  tx: TenantTx,
  ctx: { publicUrl: string; now: () => Date },
  actor: Actor,
): Promise<void> {
  const inviter = await me(tx, actor);
  if (inviter.role !== 'owner') throw forbidden('Ask an owner to invite Entrisa to help');
  const now = ctx.now();
  const until = new Date(now.getTime() + HELPER_DAYS * 24 * 60 * 60 * 1000);
  const existing = await tx
    .selectFrom('users')
    .select(['id', 'deactivated_at', 'helper_until'])
    .where('email', '=', HELPER_EMAIL)
    .executeTakeFirst();
  if (existing && !existing.deactivated_at) {
    if (!existing.helper_until) throw badRequest('That person is already on the team');
    if (new Date(existing.helper_until) > now)
      throw badRequest('Entrisa is already helping this site');
  }
  const userId = existing
    ? (
        await tx
          .updateTable('users')
          .set({ name: HELPER_NAME, role: 'admin', deactivated_at: null, helper_until: until })
          .where('id', '=', existing.id)
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id
    : (
        await tx
          .insertInto('users')
          .values({
            org_id: actor.orgId,
            email: HELPER_EMAIL,
            name: HELPER_NAME,
            role: 'admin',
            helper_until: until,
          })
          .returning('id')
          .executeTakeFirstOrThrow()
      ).id;
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  await queueLoginLink(
    tx,
    ctx,
    {
      orgId: actor.orgId,
      userId,
      email: HELPER_EMAIL,
      name: HELPER_NAME,
      organizationName: org.name,
    },
    'invite_link',
    'en',
    { validMinutes: HELPER_DAYS * 24 * 60, invitedBy: inviter.name },
  );
  await audit(tx, actor, 'user.helper_invited', userId, { until: until.toISOString() });
}
