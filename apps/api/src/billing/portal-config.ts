// The "manage" portal configuration (decision 0041): Stripe's portal without its
// own Cancel, so cancelling always goes through Entrisa's reason step. The app
// finds its own configuration by metadata, or creates it once from the
// account's default; nobody has to create it by hand.
import type Stripe from 'stripe';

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

/** The new configuration: the default's settings, with Cancel switched off. */
export function manageConfigurationParams(
  template: Stripe.BillingPortal.Configuration,
): Stripe.BillingPortal.ConfigurationCreateParams {
  const profile = template.business_profile;
  const features = template.features;
  const update = features.subscription_update;
  const products = (update.products ?? []).map((p) => ({
    product: p.product,
    prices: p.prices,
    adjustable_quantity: {
      enabled: p.adjustable_quantity.enabled,
      ...(p.adjustable_quantity.maximum !== null ? { maximum: p.adjustable_quantity.maximum } : {}),
      minimum: p.adjustable_quantity.minimum,
    },
  }));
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
      // Plan switching as the default has it: the same plans, proration and
      // trial behaviour (a switch during a trial ends it only if the default does).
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
}

/**
 * Returns a function answering the manage configuration's id, or null for the
 * account's default when it cannot be found or made (card and invoices still
 * work). Remembers the id after the first success, shares one lookup between
 * concurrent callers, and forgets a failure so the next call tries again.
 */
export function manageConfigurationResolver(
  configurations: PortalConfigurationsClient,
  options: ManageConfigurationOptions,
): () => Promise<string | null> {
  if (options.override) {
    const override = options.override;
    return () => Promise.resolve(override);
  }
  let found: Promise<string> | null = null;

  const findOrCreate = async (): Promise<string> => {
    const { data } = await configurations.list(LIST_PARAMS);
    const mine = data.find((c) => c.metadata?.purpose === MANAGE_PURPOSE);
    if (mine) return mine.id;
    const template = data.find((c) => c.is_default);
    if (!template) throw new Error('no default portal configuration to copy');
    // A copy without plans would let nobody switch plans: better the default.
    if (!template.features.subscription_update.products?.length)
      throw new Error('the default portal configuration lists no plans to copy');
    const created = await configurations.create(manageConfigurationParams(template));
    return created.id;
  };

  return async () => {
    found ??= findOrCreate();
    try {
      return await found;
    } catch (err) {
      found = null;
      options.logError(
        `Stripe portal: could not find or create the manage configuration (${(err as Error).message}); using the default`,
      );
      return null;
    }
  };
}
