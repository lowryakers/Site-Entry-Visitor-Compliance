// Billing: the site's subscription state, starting the trial through Stripe
// Checkout, managing it through Stripe's portal, and Stripe's webhook.
import { BillingState, CheckoutRequest, RedirectTo } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { applyBillingEvent, billingState, portalUrl, startCheckout } from '../billing/billing.ts';
import { WebhookSignatureError, type BillingProvider } from '../billing/provider.ts';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

// Starting a subscription or changing card, plan or cancellation is the owner's alone (decision 0022).
const owners = { access: 'user', roles: ['owner'] } as const;
const notEnabled = () =>
  new HttpError(400, 'invalid_request', 'Billing is not switched on for this installation.');

export const billingRoutes =
  (db: Database, provider: BillingProvider | null, publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.get(
      '/api/billing',
      { config: { access: 'user' }, schema: { response: { 200: BillingState } } },
      async (request) =>
        withTenant(db, userOf(request).orgId, (tx) => billingState(tx, provider !== null)),
    );

    app.post(
      '/api/billing/checkout',
      { config: owners, schema: { body: CheckoutRequest, response: { 200: RedirectTo } } },
      async (request) => {
        if (!provider) throw notEnabled();
        const { orgId, userId } = userOf(request);
        const url = await withTenant(db, orgId, (tx) =>
          startCheckout(tx, provider, { orgId, userId, plan: request.body.plan, publicUrl }),
        );
        return { url };
      },
    );

    app.post(
      '/api/billing/portal',
      { config: owners, schema: { response: { 200: RedirectTo } } },
      async (request) => {
        if (!provider) throw notEnabled();
        const url = await withTenant(db, userOf(request).orgId, (tx) =>
          portalUrl(tx, provider, publicUrl),
        );
        return { url };
      },
    );

    done();
  };

/**
 * Stripe's webhook, in its own scope so it can read the body as the exact text
 * Stripe signed. It is the one route exempt from the same-origin rule (Stripe
 * sends no Origin); its signature is its proof instead.
 */
export const billingWebhookRoute =
  (db: Database, provider: BillingProvider | null): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    app.addContentTypeParser(
      'application/json',
      { parseAs: 'string', bodyLimit: 1024 * 1024 },
      (_req, body, next) => {
        next(null, body);
      },
    );

    app.post(
      '/api/billing/webhook',
      {
        config: {
          access: 'public',
          signedWebhook: true,
          rateLimit: { max: 600, timeWindow: '1 minute' },
        },
        schema: { response: { 200: z.object({ received: z.literal(true) }) } },
      },
      async (request) => {
        if (!provider) throw notEnabled();
        if (typeof request.body !== 'string') throw badRequest('Expected the raw event');
        const signature = request.headers['stripe-signature'];
        let event;
        try {
          event = provider.parseWebhook(
            request.body,
            typeof signature === 'string' ? signature : undefined,
          );
        } catch (err) {
          if (err instanceof WebhookSignatureError) throw badRequest('Signature does not match');
          throw err;
        }
        const outcome = await applyBillingEvent(db, event);
        request.log.info({ eventId: event.id, type: event.type, outcome }, 'billing webhook');
        return { received: true as const };
      },
    );

    done();
  };
