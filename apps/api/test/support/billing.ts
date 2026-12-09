// A stand-in for Stripe: records what checkout and the portal were asked for,
// and treats a webhook as signed only when its signature is "valid".
import type {
  BillingEvent,
  BillingProvider,
  CheckoutInput,
  PortalInput,
  SubscriptionSnapshot,
} from '../../src/billing/provider.ts';
import { WebhookSignatureError } from '../../src/billing/provider.ts';

export class FakeBilling implements BillingProvider {
  readonly checkouts: CheckoutInput[] = [];
  readonly portals: string[] = [];
  /** Every portal request as asked, cancel flow included. */
  readonly portalInputs: PortalInput[] = [];

  createCheckout(input: CheckoutInput): Promise<string> {
    this.checkouts.push(input);
    return Promise.resolve(`https://checkout.example/session/${this.checkouts.length}`);
  }

  createPortal(input: PortalInput): Promise<string> {
    this.portals.push(input.customerId);
    this.portalInputs.push(input);
    return Promise.resolve('https://billing.example/portal');
  }

  parseWebhook(rawBody: string, signature: string | undefined): BillingEvent {
    if (signature !== 'valid') throw new WebhookSignatureError('bad signature');
    const parsed = JSON.parse(rawBody) as Omit<BillingEvent, 'created' | 'subscription'> & {
      created: string;
      subscription:
        | (Omit<SubscriptionSnapshot, 'trialEnd' | 'currentPeriodEnd' | 'cancelAt'> & {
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
        trialEnd: parsed.subscription.trialEnd ? new Date(parsed.subscription.trialEnd) : null,
        currentPeriodEnd: parsed.subscription.currentPeriodEnd
          ? new Date(parsed.subscription.currentPeriodEnd)
          : null,
        cancelAt: parsed.subscription.cancelAt ? new Date(parsed.subscription.cancelAt) : null,
      },
    };
  }
}
