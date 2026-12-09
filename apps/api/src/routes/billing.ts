// Billing: the site's subscription state, starting the trial through Stripe
// Checkout, managing it through Stripe's portal, and Stripe's webhook.
import { BillingState, CheckoutRequest, RedirectTo } from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  applyBillingEvent,
  billingState,
  cancelPortalUrl,
  portalUrl,
  startCheckout,
} from '../billing/billing.ts';
import { WebhookSignatureError, type BillingProvider } from '../billing/provider.ts';
import type { Database } from '../db/database.ts';
import { withTenant } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { userOf } from '../http/user-auth.ts';

// Starting a subscription or changing card, plan or cancellation is the owner's alone (decision 0022).
const owners = { access: 'user', roles: ['owner'] } as const;
const forStaff = (state: BillingState): BillingState => ({
  ...state,
  plan: null,
  trialEnd: null,
  currentPeriodEnd: null,
  cancelAtPeriodEnd: false,
  cancelAt: null,
});
const notEnabled = () =>
  new HttpError(400, 'invalid_request', 'Billing is not switched on for this installation.');

export const billingRoutes =
  (db: Database, provider: BillingProvider | null, publicUrl: string): FastifyPluginCallbackZod =>
  (app, _options, done) => {
    // Every role reads this: each screen needs to know whether the QR code is
    // live. Staff get only that, the subscription's status and the deletion
    // date (for the lapsed banner and "download your records"); the plan and
    // its dates are for owners and admins (decision 0026).
    app.get(
      '/api/billing',
      { config: { access: 'user' }, schema: { response: { 200: BillingState } } },
      async (request) => {
        const { orgId, role } = userOf(request);
        const state = await withTenant(db, orgId, (tx) => billingState(tx, provider !== null));
        return role === 'staff' ? forStaff(state) : state;
      },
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

    // Straight to cancelling in Stripe's portal, and back to Billing afterwards.
    app.post(
      '/api/billing/portal/cancel',
      { config: owners, schema: { response: { 200: RedirectTo } } },
      async (request) => {
        if (!provider) throw notEnabled();
        const url = await withTenant(db, userOf(request).orgId, (tx) =>
          cancelPortalUrl(tx, provider, publicUrl),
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
