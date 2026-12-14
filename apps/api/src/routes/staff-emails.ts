// Staff emails (decision 0078): the weekly summary and the daily on-site log.
// The account owner only: the daily log sends visitor names to any address the
// owner types, so admins, staff and the Entrisa helper get 403.
import { StaffEmailSettings, StaffEmailSettingsUpdate } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { emailSettings, saveEmailSettings } from '../domain/staff-emails.ts';
import { userOf } from '../http/user-auth.ts';

const owners = { access: 'user', roles: ['owner'] } as const;

export const staffEmailRoutes =
  (db: Database): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/staff/email-settings',
      { config: owners, schema: { response: { 200: StaffEmailSettings } } },
      async (request) => withTenant(db, userOf(request).orgId, emailSettings),
    );

    app.put(
      '/api/staff/email-settings',
      {
        config: owners,
        schema: { body: StaffEmailSettingsUpdate, response: { 200: StaffEmailSettings } },
      },
      async (request) => {
        const { orgId, userId } = userOf(request);
        return withTenant(db, orgId, (tx) =>
          saveEmailSettings(tx, { orgId, userId }, request.body),
        );
      },
    );
    done();
  };
