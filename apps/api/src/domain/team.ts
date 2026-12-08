// The people who can sign in to a site's own screens (decision 0022): invited
// by email, each an owner, admin or staff member.
//
// - Owners and admins manage the team; only an owner can make, change or
//   remove an owner, so an admin can never lock the owner out.
// - Nobody changes their own role or removes themselves: a site always keeps
//   someone who can manage it.
// - Removing someone ends their sessions at once and keeps their name on the
//   records they made.
import type { Language, Role, TeamMember } from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError, notFound } from '../http/http-error.ts';
import { INVITE_LINK_DAYS, queueLoginLink } from './accounts.ts';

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
    .select(['id', 'role'])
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
