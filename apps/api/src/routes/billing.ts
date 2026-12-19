// Billing: the site's subscription state, starting the trial through Stripe
// Checkout, managing it through Stripe's portal, and Stripe's webhook.
import {
  BillingState,
  CancelRequest,
  CheckoutRequest,
  GuaranteeRefunded,
  GuaranteeRefundRequest,
  GuaranteeState,
  RedirectTo,
} from '@app/shared';
import type { FastifyPluginCallbackZod } from 'fastify-type-provider-zod';
import { z } from 'zod';
import {
  applyBillingEvent,
  billingState,
  cancelPortalUrl,
  portalUrl,
  resumePlan,
  startCheckout,
} from '../billing/billing.ts';
import { guaranteeState, requestGuaranteeRefund } from '../billing/guarantee.ts';
import { WebhookSignatureError, type BillingProvider } from '../billing/provider.ts';
import { NO_COUPONS, type RetentionCoupons } from '../billing/retention.ts';
import { referralAfterEvent, reverseReferral } from '../billing/referrals.ts';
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
  (
    db: Database,
    provider: BillingProvider | null,
    publicUrl: string,
    options: {
      coupons: RetentionCoupons;
      emailQueued: () => void;
      /** The clock the 60-day refund window is judged by (tests move it). */
      now?: () => Date;
    } = {
      coupons: NO_COUPONS,
      emailQueued: () => undefined,
    },
  ): FastifyPluginCallbackZod =>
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
          startCheckout(tx, provider, {
            orgId,
            userId,
            plan: request.body.plan,
            language: request.body.language,
            publicUrl,
          }),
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

    // "Keep my plan": takes a scheduled cancellation off in Stripe (decision 0041).
    app.post(
      '/api/billing/resume',
      {
        config: { ...owners, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { response: { 200: z.object({ resumed: z.literal(true) }) } },
      },
      async (request) => {
        if (!provider) throw notEnabled();
        const { orgId, userId } = userOf(request);
        await withTenant(db, orgId, (tx) => resumePlan(tx, provider, { orgId, userId }));
        return { resumed: true as const };
      },
    );

    // The owner's reason, then straight to cancelling in Stripe's portal (with
    // the coupon that fits, decision 0038), and back to Billing afterwards.
    app.post(
      '/api/billing/portal/cancel',
      {
        // Each call opens a Stripe portal session, and may email the company inbox.
        config: { ...owners, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { body: CancelRequest, response: { 200: RedirectTo } },
      },
      async (request) => {
        if (!provider) throw notEnabled();
        const { orgId, userId } = userOf(request);
        const { url, feedbackQueued } = await withTenant(db, orgId, (tx) =>
          cancelPortalUrl(tx, provider, publicUrl, {
            orgId,
            userId,
            reason: request.body.reason,
            note: request.body.note,
            coupons: options.coupons,
            log: request.log,
          }),
        );
        if (feedbackQueued) options.emailQueued();
        return { url };
      },
    );

    // The 60-day full refund (decision 0080): whether it can be asked for, and
    // for how much, worked out from Stripe. Each read asks Stripe.
    const now = options.now ?? (() => new Date());
    app.get(
      '/api/billing/guarantee',
      {
        config: { ...owners, rateLimit: { max: 30, timeWindow: '1 minute' } },
        schema: { response: { 200: GuaranteeState } },
      },
      async (request) => {
        if (!provider) return { state: 'none' as const };
        return guaranteeState(db, provider, userOf(request).orgId, now());
      },
    );

    // Refunds everything paid and ends the plan now. A repeat gets the first answer.
    app.post(
      '/api/billing/guarantee/refund',
      {
        config: { ...owners, rateLimit: { max: 10, timeWindow: '1 minute' } },
        schema: { body: GuaranteeRefundRequest, response: { 200: GuaranteeRefunded } },
      },
      async (request) => {
        if (!provider) throw notEnabled();
        const { orgId, userId } = userOf(request);
        const result = await requestGuaranteeRefund(
          db,
          provider,
          { orgId, userId, language: request.body.language },
          now(),
        );
        options.emailQueued();
        // A referred site's refund takes its unused referral credit back, on
        // both sides (decision 0098). After the refund, never a reason for it to fail.
        try {
          await reverseReferral(
            db,
            { provider, publicUrl, emailQueued: options.emailQueued, log: request.log, now },
            orgId,
          );
        } catch (err) {
          request.log.error({ err }, 'referral: reversal after the refund failed');
        }
        return result;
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
  (
    db: Database,
    provider: BillingProvider | null,
    /** For referral credits (decision 0098), which follow each event. */
    referrals: { publicUrl: string; emailQueued: () => void } | null = null,
  ): FastifyPluginCallbackZod =>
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
        // The event lists only the discount's id: its facts come from Stripe
        // (decision 0104). A failed read answers 500, so Stripe sends it again.
        const sub = event.subscription;
        const discount = sub?.hasDiscount
          ? await provider.subscriptionDiscount(sub.subscriptionId)
          : null;
        const outcome = await applyBillingEvent(db, event, discount);
        request.log.info({ eventId: event.id, type: event.type, outcome }, 'billing webhook');
        // Referral credits (decision 0098): after the event is applied, and never
        // a reason to fail it (what is left undone, the jobs loop retries).
        if (referrals) {
          const referral = await referralAfterEvent(
            db,
            { provider, ...referrals, log: request.log },
            event,
          );
          if (referral !== 'ignored' && referral !== 'none')
            request.log.info({ eventId: event.id, referral }, 'referral after billing event');
        }
        return { received: true as const };
      },
    );

    done();
  };
