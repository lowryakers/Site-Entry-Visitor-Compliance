// A site's locations, and adding one after sign-up (decision 0093). Everyone
// signed in sees the list; owners and admins see what adding one costs and
// add it. That is the one billing change an admin may make (decision 0093
// amends 0022 for this action only).
import { AddLocationRequest, LocationAdded, LocationInfos, LocationPreview } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { BillingProvider } from '../billing/provider.ts';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { addLocation, listLocations, locationPreview } from '../domain/locations.ts';
import { userOf } from '../http/user-auth.ts';

const editors = { access: 'user', roles: ['owner', 'admin'] } as const;

export const locationRoutes =
  (
    db: Database,
    provider: BillingProvider | null,
    publicUrl: string,
    options: { emailQueued: () => void },
  ): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/locations',
      { config: { access: 'user' }, schema: { response: { 200: LocationInfos } } },
      async (request) => withTenant(db, userOf(request).orgId, (tx) => listLocations(tx)),
    );

    // Each read asks Stripe for an invoice preview.
    app.get(
      '/api/locations/preview',
      {
        config: { ...editors, rateLimit: { max: 30, timeWindow: '1 minute' } },
        schema: { response: { 200: LocationPreview } },
      },
      async (request) =>
        withTenant(db, userOf(request).orgId, (tx) => locationPreview(tx, provider)),
    );

    app.post(
      '/api/locations',
      {
        config: { ...editors, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { body: AddLocationRequest, response: { 200: LocationAdded } },
      },
      async (request) => {
        const { orgId, userId, role } = userOf(request);
        const { added, ownersEmailed } = await addLocation(
          db,
          provider,
          { orgId, userId, role: role === 'owner' ? 'owner' : 'admin', log: request.log },
          request.body,
          publicUrl,
        );
        if (ownersEmailed) options.emailQueued();
        return added;
      },
    );

    done();
  };
