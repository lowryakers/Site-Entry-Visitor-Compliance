// Lead follow-up routes (decision 0023).
import { LeadsConfig } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import type { LeadsSettings } from './settings.ts';

export const leadsRoutes =
  (settings: LeadsSettings): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // Whether the sign-up form offers the optional mobile number. Off until
    // LEADS_PHONE_CAPTURE is set, so the field stays hidden in production.
    app.get(
      '/api/leads/config',
      { config: { access: 'public' }, schema: { response: { 200: LeadsConfig } } },
      () => ({ phoneCapture: settings.enabled && settings.phoneCapture }),
    );
    done();
  };
