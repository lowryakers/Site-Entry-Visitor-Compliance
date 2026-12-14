// The "manage" portal configuration (decision 0041): Stripe's portal without its
// own Cancel, so cancelling always goes through Entrisa's reason step. The app
// finds its own configuration by metadata, or creates it from the account's
// default; nobody has to create it by hand.
//
// The plans a customer may switch to in it are exactly the two current prices
// (decision 0067). A manage configuration listing anything else (the earlier
// $39 / $390 prices, say) is never reused, so nobody can switch onto an old
// price; a new one is created instead. List and create only: an existing
// configuration, the default included, is never changed.
import type Stripe from 'stripe';
import type { CurrentPrices } from './prices.ts';

/** Marks the configuration this app created; how it finds it again. */
export const MANAGE_PURPOSE = 'manage_no_cancel';

/**
 * How the configurations are listed. Stripe leaves the plans a customer may
 * switch between (`subscription_update.products`) out of a configuration
 * unless asked for them; without them the copy would have no plans.
 */
export const LIST_PARAMS: Stripe.BillingPortal.ConfigurationListParams = {
  active: true,
  limit: 100,
  expand: ['data.features.subscription_update.products'],
};

/**
 * All the resolver may do with Stripe's portal configurations: list and create.
 * No update and no delete, so the account's default (the template) can never
 * be changed from here.
 */
export interface PortalConfigurationsClient {
  list(
    params: Stripe.BillingPortal.ConfigurationListParams,
  ): PromiseLike<{ data: Stripe.BillingPortal.Configuration[] }>;
  create(
    params: Stripe.BillingPortal.ConfigurationCreateParams,
  ): PromiseLike<Stripe.BillingPortal.Configuration>;
}

/** Whether a configuration's switchable plans are exactly the two current prices. */
export function listsExactly(
  configuration: Stripe.BillingPortal.Configuration,
  prices: CurrentPrices,
): boolean {
  const products = configuration.features.subscription_update.products ?? [];
  const [only] = products;
  if (products.length !== 1 || !only || only.product !== prices.monthly.product) return false;
  const want = [prices.monthly.id, prices.yearly.id].sort();
  const have = [...only.prices].sort();
  return have.length === want.length && have.every((id, i) => id === want[i]);
}

/**
 * The new configuration: the default's settings, with Cancel switched off, and
 * the two current prices as the only plans to switch between.
 */
export function manageConfigurationParams(
  template: Stripe.BillingPortal.Configuration,
  prices: CurrentPrices,
): Stripe.BillingPortal.ConfigurationCreateParams {
  const profile = template.business_profile;
  const features = template.features;
  const update = features.subscription_update;
  // The quantity rule (a price per location) as the default has it for this
  // product, or for its first product, or fixed when it lists none.
  const templateProducts = update.products ?? [];
  const quantity = (
    templateProducts.find((p) => p.product === prices.monthly.product) ?? templateProducts[0]
  )?.adjustable_quantity;
  const products = [
    {
      product: prices.monthly.product,
      prices: [prices.monthly.id, prices.yearly.id],
      adjustable_quantity: quantity
        ? {
            enabled: quantity.enabled,
            ...(quantity.maximum !== null ? { maximum: quantity.maximum } : {}),
            minimum: quantity.minimum,
          }
        : { enabled: false },
    },
  ];
  // The default's own list, or price alone when it has none. Stripe refuses a
  // configuration whose plans have an adjustable quantity (a price per
  // location) unless quantity is among the allowed updates, so it is added then.
  const allowedUpdates: Stripe.BillingPortal.ConfigurationCreateParams.Features.SubscriptionUpdate.DefaultAllowedUpdate[] =
    update.default_allowed_updates.length > 0 ? [...update.default_allowed_updates] : ['price'];
  if (products.some((p) => p.adjustable_quantity.enabled) && !allowedUpdates.includes('quantity'))
    allowedUpdates.push('quantity');
  return {
    business_profile: {
      ...(profile.headline ? { headline: profile.headline } : {}),
      ...(profile.privacy_policy_url ? { privacy_policy_url: profile.privacy_policy_url } : {}),
      ...(profile.terms_of_service_url
        ? { terms_of_service_url: profile.terms_of_service_url }
        : {}),
    },
    ...(template.default_return_url ? { default_return_url: template.default_return_url } : {}),
    features: {
      customer_update: {
        enabled: features.customer_update.enabled,
        allowed_updates: features.customer_update.allowed_updates,
      },
      invoice_history: { enabled: true },
      payment_method_update: { enabled: true },
      subscription_cancel: { enabled: false },
      // Plan switching between the current prices only, with the default's
      // proration and trial behaviour (a switch during a trial ends it only if
      // the default does).
      subscription_update: {
        enabled: true,
        default_allowed_updates: allowedUpdates,
        products,
        proration_behavior: update.proration_behavior,
        trial_update_behavior: update.trial_update_behavior,
      },
    },
    metadata: { purpose: MANAGE_PURPOSE },
  };
}

export interface ManageConfigurationOptions {
  /** STRIPE_PORTAL_CONFIGURATION_MANAGE: an optional override; when set, Stripe is not asked. */
  override?: string | null;
  /** Called when finding or creating fails; the portal then opens with the default. */
  logError: (message: string) => void;
  /** The two prices new checkouts use (decision 0067); throws when they cannot be had. */
  currentPrices: () => Promise<CurrentPrices>;
}

/**
 * Returns a function answering the manage configuration's id, or null for the
 * account's default when it cannot be found or made (card and invoices still
 * work). Remembers the id for the current pair of prices, shares one lookup
 * between concurrent callers, looks again when the prices change, and forgets
 * a failure so the next call tries again.
 */
export function manageConfigurationResolver(
  configurations: PortalConfigurationsClient,
  options: ManageConfigurationOptions,
): () => Promise<string | null> {
  if (options.override) {
    const override = options.override;
    return () => Promise.resolve(override);
  }
  let found: { key: string; id: Promise<string> } | null = null;

  const findOrCreate = async (prices: CurrentPrices): Promise<string> => {
    const { data } = await configurations.list(LIST_PARAMS);
    // Only one of the app's own that lists exactly today's two prices.
    const mine = data.find(
      (c) => c.metadata?.purpose === MANAGE_PURPOSE && !c.is_default && listsExactly(c, prices),
    );
    if (mine) return mine.id;
    const template = data.find((c) => c.is_default);
    if (!template) throw new Error('no default portal configuration to copy');
    const created = await configurations.create(manageConfigurationParams(template, prices));
    return created.id;
  };

  return async () => {
    try {
      const prices = await options.currentPrices();
      const key = `${prices.monthly.id} ${prices.yearly.id}`;
      if (found?.key !== key) found = { key, id: findOrCreate(prices) };
      return await found.id;
    } catch (err) {
      found = null;
      options.logError(
        `Stripe portal: could not find or create the manage configuration (${(err as Error).message}); using the default`,
      );
      return null;
    }
  };
}
