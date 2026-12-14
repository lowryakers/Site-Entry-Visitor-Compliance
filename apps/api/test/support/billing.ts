// A stand-in for Stripe: records what checkout and the portal were asked for,
// and treats a webhook as signed only when its signature is "valid".
import type {
  BillingEvent,
  BillingProvider,
  CheckoutInput,
  PortalInput,
  SubscriptionSnapshot,
} from '../../src/billing/provider.ts';
import { PlanEndedError, WebhookSignatureError } from '../../src/billing/provider.ts';
import type { CouponFacts } from '../../src/billing/retention.ts';

export class FakeBilling implements BillingProvider {
  readonly checkouts: CheckoutInput[] = [];
  readonly portals: string[] = [];
  /** Every portal request as asked, cancel flow included. */
  readonly portalInputs: PortalInput[] = [];
  /** What subscriptionHasDiscount answers: true, false, or 'throw' (a failed read). */
  hasDiscount: boolean | 'throw' = false;
  /** Make a portal request carrying a retention coupon fail, as Stripe does for an unknown coupon. */
  rejectCoupons = false;
  /** How long createPortal takes to answer, as a slow Stripe would. */
  portalDelayMs = 0;
  readonly discountChecks: string[] = [];
  /** Every subscription "Keep my plan" asked Stripe to resume. */
  readonly resumes: string[] = [];

  createCheckout(input: CheckoutInput): Promise<string> {
    this.checkouts.push(input);
    return Promise.resolve(`https://checkout.example/session/${this.checkouts.length}`);
  }

  createPortal(input: PortalInput): Promise<string> {
    this.portals.push(input.customerId);
    this.portalInputs.push(input);
    if (this.rejectCoupons && input.flow?.retentionCoupon)
      return Promise.reject(new Error(`No such coupon: '${input.flow.retentionCoupon}'`));
    if (this.portalDelayMs > 0)
      return new Promise((resolve) => {
        setTimeout(() => {
          resolve('https://billing.example/portal');
        }, this.portalDelayMs);
      });
    return Promise.resolve('https://billing.example/portal');
  }

  subscriptionHasDiscount(subscriptionId: string): Promise<boolean> {
    this.discountChecks.push(subscriptionId);
    if (this.hasDiscount === 'throw') return Promise.reject(new Error('Stripe is unreachable'));
    return Promise.resolve(this.hasDiscount);
  }

  /** What resumeSubscription answers: true (Stripe changed something), false, or 'ended'. */
  resumeResult: boolean | 'ended' = true;

  resumeSubscription(subscriptionId: string): Promise<boolean> {
    if (this.resumeResult === 'ended')
      return Promise.reject(new PlanEndedError('This plan has ended.'));
    this.resumes.push(subscriptionId);
    return Promise.resolve(this.resumeResult);
  }

  /** The manage portal configuration (decision 0041); null stands for Stripe's default. */
  manageConfiguration: string | null = 'bpc_fake_manage';

  manageConfigurationId(): Promise<string | null> {
    return Promise.resolve(this.manageConfiguration);
  }

  /** Coupons Stripe "has", by id (decision 0038); anything else is not found. */
  coupons: Record<string, CouponFacts> = {};

  couponFacts(id: string): Promise<CouponFacts | null> {
    return Promise.resolve(this.coupons[id] ?? null);
  }

  /** What checkPrices answers (decision 0067). */
  pricesUsable = true;

  checkPrices(): Promise<boolean> {
    return Promise.resolve(this.pricesUsable);
  }

  parseWebhook(rawBody: string, signature: string | undefined): BillingEvent {
    if (signature !== 'valid') throw new WebhookSignatureError('bad signature');
    const parsed = JSON.parse(rawBody) as Omit<BillingEvent, 'created' | 'subscription'> & {
      created: string;
      subscription:
        | (Omit<
            SubscriptionSnapshot,
            'trialEnd' | 'currentPeriodEnd' | 'cancelAt' | 'unitAmountCents'
          > & {
            unitAmountCents?: number | null;
            trialEnd: string | null;
            currentPeriodEnd: string | null;
            cancelAt?: string | null;
          })
        | null;
    };
    return {
      ...parsed,
      created: new Date(parsed.created),
      subscription: parsed.subscription && {
        ...parsed.subscription,
        unitAmountCents: parsed.subscription.unitAmountCents ?? null,
        trialEnd: parsed.subscription.trialEnd ? new Date(parsed.subscription.trialEnd) : null,
        currentPeriodEnd: parsed.subscription.currentPeriodEnd
          ? new Date(parsed.subscription.currentPeriodEnd)
          : null,
        cancelAt: parsed.subscription.cancelAt ? new Date(parsed.subscription.cancelAt) : null,
      },
    };
  }
}
