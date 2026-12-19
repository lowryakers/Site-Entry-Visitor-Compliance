// Owners and admins managing who can sign in to the site (decision 0022).
import { PeopleList, PeopleListRequest, Team, TeamInvite, TeamRoleChange } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import {
  changeRole,
  invite,
  inviteHelper,
  inviteList,
  listTeam,
  removeMember,
} from '../domain/team.ts';
import { userOf } from '../http/user-auth.ts';

const managers = { access: 'user', roles: ['owner', 'admin'] } as const;
const owners = { access: 'user', roles: ['owner'] } as const;
const TeamList = z.object({ list: PeopleList, team: Team });
const MemberParams = z.object({ userId: z.uuid() });

export const teamRoutes =
  (deps: {
    db: Database;
    publicUrl: string;
    emailQueued: () => void;
    now: () => Date;
  }): FastifyPluginCallbackZod =>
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

    // "Add a list" (decision 0074): a preview with each bad row named, or,
    // with `add`, every good row invited as staff in one go.
    app.post(
      '/api/staff/team/list',
      {
        config: { ...managers, rateLimit: { max: 20, timeWindow: '1 minute' } },
        schema: { body: PeopleListRequest, response: { 200: TeamList } },
      },
      async (request) => {
        const result = await asManager(request, async (tx, actor) => ({
          list: await inviteList(tx, deps, actor, request.body),
          team: await listTeam(tx, actor),
        }));
        if (result.list.added) deps.emailQueued();
        return result;
      },
    );

    // Entrisa as a helper for 7 days (decision 0074). Owners only; the
    // address is fixed in code.
    app.post(
      '/api/staff/team/helper',
      { config: owners, schema: { response: { 200: Team } } },
      async (request) => {
        const team = await asManager(request, async (tx, actor) => {
          await inviteHelper(tx, deps, actor);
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
          await changeRole(
            tx,
            actor,
            request.params.userId,
            request.body.role,
            request.body.locations,
          );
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
