// Owners and admins managing who can sign in to the site (decision 0022).
import { Team, TeamInvite, TeamRoleChange } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { changeRole, invite, listTeam, removeMember } from '../domain/team.ts';
import { userOf } from '../http/user-auth.ts';

const managers = { access: 'user', roles: ['owner', 'admin'] } as const;
const MemberParams = z.object({ userId: z.uuid() });

export const teamRoutes =
  (deps: { db: Database; publicUrl: string; emailQueued: () => void }): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    type Actor = { orgId: string; userId: string };
    const asManager = <T>(
      request: Parameters<typeof userOf>[0],
      work: (tx: TenantTx, actor: Actor) => Promise<T>,
    ) => {
      const { orgId, userId } = userOf(request);
      return withTenant(deps.db, orgId, (tx) => work(tx, { orgId, userId }));
    };

    app.get(
      '/api/staff/team',
      { config: managers, schema: { response: { 200: Team } } },
      async (request) => asManager(request, (tx, actor) => listTeam(tx, actor)),
    );

    app.post(
      '/api/staff/team',
      { config: managers, schema: { body: TeamInvite, response: { 200: Team } } },
      async (request) => {
        const team = await asManager(request, async (tx, actor) => {
          await invite(tx, deps, actor, request.body);
          return listTeam(tx, actor);
        });
        deps.emailQueued();
        return team;
      },
    );

    app.put(
      '/api/staff/team/:userId',
      {
        config: managers,
        schema: { params: MemberParams, body: TeamRoleChange, response: { 200: Team } },
      },
      async (request) =>
        asManager(request, async (tx, actor) => {
          await changeRole(tx, actor, request.params.userId, request.body.role);
          return listTeam(tx, actor);
        }),
    );

    app.delete(
      '/api/staff/team/:userId',
      { config: managers, schema: { params: MemberParams, response: { 200: Team } } },
      async (request) =>
        asManager(request, async (tx, actor) => {
          await removeMember(tx, actor, request.params.userId);
          return listTeam(tx, actor);
        }),
    );

    done();
  };
