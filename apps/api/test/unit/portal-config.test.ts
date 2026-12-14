// The "manage" portal configuration (decision 0041): found by its metadata, or
// created once from the account's default with Cancel off; an override wins;
// a Stripe error falls back to the default. Its plans are exactly the two
// current prices (decision 0067): one listing the earlier prices is skipped. And "Keep my plan" against Stripe:
// an ended subscription is refused, and nothing is written when nothing is set.
import { readFile } from 'node:fs/promises';
import type Stripe from 'stripe';
import { describe, expect, it } from 'vitest';
import {
  LIST_PARAMS,
  MANAGE_PURPOSE,
  manageConfigurationParams,
  manageConfigurationResolver,
  type PortalConfigurationsClient,
} from '../../src/billing/portal-config.ts';
import { PlanEndedError, portalSessionParams, resumeWith } from '../../src/billing/provider.ts';
import type { CurrentPrices } from '../../src/billing/prices.ts';

const DEFAULT_ID = 'bpc_default';

/** Today's prices, as the price resolver answers them (decision 0067). */
const CURRENT: CurrentPrices = {
  monthly: { id: 'price_new_monthly', product: 'prod_entrisa', unitAmountCents: 4900 },
  yearly: { id: 'price_new_yearly', product: 'prod_entrisa', unitAmountCents: 49000 },
};
/** The plans block of a configuration that lists the given prices. */
const listing = (prices: string[]) => ({
  features: {
    ...defaultConfiguration.features,
    subscription_update: {
      ...defaultConfiguration.features.subscription_update,
      products: [
        {
          product: 'prod_entrisa',
          prices,
          adjustable_quantity: { enabled: true, maximum: null, minimum: 1 },
        },
      ],
    },
  },
});

/** The account's default configuration, as Stripe returns it. */
const defaultConfiguration = {
  id: DEFAULT_ID,
  object: 'billing_portal.configuration',
  active: true,
  is_default: true,
  metadata: {},
  default_return_url: 'https://app.entrisa.test/app/billing',
  business_profile: {
    headline: 'Entrisa billing',
    privacy_policy_url: 'https://entrisa.test/privacy',
    terms_of_service_url: 'https://entrisa.test/terms',
  },
  features: {
    customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
    invoice_history: { enabled: true },
    payment_method_update: { enabled: true },
    subscription_cancel: { enabled: true, mode: 'at_period_end' },
    subscription_update: {
      enabled: true,
      default_allowed_updates: ['price', 'quantity'],
      products: [
        {
          product: 'prod_entrisa',
          // The default still lists the earlier $39 / $390 prices.
          prices: ['price_old_monthly', 'price_old_yearly'],
          adjustable_quantity: { enabled: true, maximum: null, minimum: 1 },
        },
      ],
      proration_behavior: 'create_prorations',
      trial_update_behavior: 'continue_trial',
    },
  },
} as unknown as Stripe.BillingPortal.Configuration;

const configuration = (id: string, extra: object) =>
  ({
    ...defaultConfiguration,
    id,
    is_default: false,
    ...extra,
  }) as Stripe.BillingPortal.Configuration;

/** A stand-in for stripe.billingPortal.configurations: list and create only. */
function fakeConfigurations(
  existing: Stripe.BillingPortal.Configuration[],
  fail: { list?: boolean; create?: boolean } = {},
) {
  const calls = {
    list: [] as Stripe.BillingPortal.ConfigurationListParams[],
    create: [] as Stripe.BillingPortal.ConfigurationCreateParams[],
  };
  const client: PortalConfigurationsClient = {
    async list(params) {
      calls.list.push(params);
      await Promise.resolve();
      if (fail.list) throw new Error('The provided key does not have the required permissions');
      // As Stripe does: the plans are left out unless asked for.
      const expanded = params.expand?.includes('data.features.subscription_update.products');
      return {
        data: existing.map((c) =>
          expanded
            ? c
            : ({
                ...c,
                features: {
                  ...c.features,
                  subscription_update: { ...c.features.subscription_update, products: undefined },
                },
              } as unknown as Stripe.BillingPortal.Configuration),
        ),
      };
    },
    async create(params) {
      calls.create.push(params);
      await new Promise((resolve) => setTimeout(resolve, 5));
      if (fail.create) throw new Error('subscription_update.products is invalid');
      return configuration(`bpc_created_${String(calls.create.length)}`, {
        metadata: params.metadata,
      });
    },
  };
  return { client, calls };
}

const quiet = () => {
  const errors: string[] = [];
  return {
    errors,
    logError: (m: string) => errors.push(m),
    currentPrices: () => Promise.resolve(CURRENT),
  };
};

describe('the manage portal configuration', () => {
  it('a) uses an existing configuration marked purpose=manage_no_cancel, without creating one', async () => {
    const mine = configuration('bpc_mine', {
      metadata: { purpose: MANAGE_PURPOSE },
      ...listing(['price_new_yearly', 'price_new_monthly']),
    });
    const { client, calls } = fakeConfigurations([defaultConfiguration, mine]);
    const id = manageConfigurationResolver(client, quiet());
    expect(await id()).toBe('bpc_mine');
    expect(calls.list).toEqual([LIST_PARAMS]);
    expect(calls.create).toEqual([]);
  });

  it('b) creates one from the default, once, with Cancel off and the rest kept', async () => {
    const { client, calls } = fakeConfigurations([defaultConfiguration]);
    const id = manageConfigurationResolver(client, quiet());
    expect(await id()).toBe('bpc_created_1');
    expect(calls.create).toHaveLength(1);
    expect(calls.create[0]).toEqual({
      business_profile: {
        headline: 'Entrisa billing',
        privacy_policy_url: 'https://entrisa.test/privacy',
        terms_of_service_url: 'https://entrisa.test/terms',
      },
      default_return_url: 'https://app.entrisa.test/app/billing',
      features: {
        customer_update: { enabled: true, allowed_updates: ['email', 'address'] },
        invoice_history: { enabled: true },
        payment_method_update: { enabled: true },
        subscription_cancel: { enabled: false },
        subscription_update: {
          enabled: true,
          default_allowed_updates: ['price', 'quantity'],
          products: [
            {
              product: 'prod_entrisa',
              prices: ['price_new_monthly', 'price_new_yearly'],
              adjustable_quantity: { enabled: true, minimum: 1 },
            },
          ],
          proration_behavior: 'create_prorations',
          trial_update_behavior: 'continue_trial',
        },
      },
      metadata: { purpose: MANAGE_PURPOSE },
    });
  });

  describe('plan switching follows the default', () => {
    /** The default with its plan-switch settings replaced. */
    const templateWith = (update: object, adjustable: boolean) =>
      ({
        ...defaultConfiguration,
        features: {
          ...defaultConfiguration.features,
          subscription_update: {
            ...defaultConfiguration.features.subscription_update,
            products: [
              {
                product: 'prod_entrisa',
                prices: ['price_monthly'],
                adjustable_quantity: { enabled: adjustable, maximum: null, minimum: 1 },
              },
            ],
            ...update,
          },
        },
      }) as Stripe.BillingPortal.Configuration;
    const switching = (template: Stripe.BillingPortal.Configuration) => {
      const features = manageConfigurationParams(template, CURRENT).features;
      return { update: features.subscription_update, cancel: features.subscription_cancel };
    };

    it("keeps the default's ['price', 'quantity'] for a price per location", () => {
      const { update, cancel } = switching(
        templateWith({ default_allowed_updates: ['price', 'quantity'] }, true),
      );
      expect(update?.default_allowed_updates).toEqual(['price', 'quantity']);
      expect(cancel).toEqual({ enabled: false });
    });

    it('with an empty list and an adjustable plan, allows price and quantity', () => {
      const { update, cancel } = switching(templateWith({ default_allowed_updates: [] }, true));
      expect(update?.default_allowed_updates).toEqual(['price', 'quantity']);
      expect(cancel).toEqual({ enabled: false });
    });

    it('adds quantity when the default leaves it out but a plan is adjustable (Stripe refuses otherwise)', () => {
      const { update } = switching(templateWith({ default_allowed_updates: ['price'] }, true));
      expect(update?.default_allowed_updates).toEqual(['price', 'quantity']);
    });

    it('with an empty list and no adjustable plan, allows price only', () => {
      const { update } = switching(templateWith({ default_allowed_updates: [] }, false));
      expect(update?.default_allowed_updates).toEqual(['price']);
    });

    it("copies the default's proration and trial behaviour", () => {
      for (const [proration, trial] of [
        ['create_prorations', 'continue_trial'],
        ['always_invoice', 'end_trial'],
        ['none', 'continue_trial'],
      ] as const) {
        const { update, cancel } = switching(
          templateWith({ proration_behavior: proration, trial_update_behavior: trial }, true),
        );
        expect(update?.proration_behavior).toBe(proration);
        expect(update?.trial_update_behavior).toBe(trial);
        expect(cancel).toEqual({ enabled: false });
      }
    });
  });

  it('lists with the plans expanded; a default without plans still gives the two current prices', async () => {
    expect(LIST_PARAMS).toEqual({
      active: true,
      limit: 100,
      expand: ['data.features.subscription_update.products'],
    });
    const noPlans = {
      ...defaultConfiguration,
      features: {
        ...defaultConfiguration.features,
        subscription_update: { ...defaultConfiguration.features.subscription_update, products: [] },
      },
    } as Stripe.BillingPortal.Configuration;
    const { client, calls } = fakeConfigurations([noPlans]);
    expect(await manageConfigurationResolver(client, quiet())()).toBe('bpc_created_1');
    expect(calls.create[0]?.features.subscription_update?.products).toEqual([
      {
        product: 'prod_entrisa',
        prices: ['price_new_monthly', 'price_new_yearly'],
        adjustable_quantity: { enabled: false },
      },
    ]);
  });

  describe('the plans are exactly the two current prices (decision 0067)', () => {
    it('skips a manage configuration that lists the old prices, creates one with the current two, and never changes the default', async () => {
      const stale = configuration('bpc_stale', {
        metadata: { purpose: MANAGE_PURPOSE },
        ...listing(['price_old_monthly', 'price_old_yearly']),
      });
      const before = structuredClone(defaultConfiguration);
      const { client, calls } = fakeConfigurations([defaultConfiguration, stale]);
      const id = manageConfigurationResolver(client, quiet());
      expect(await id()).toBe('bpc_created_1');
      expect(calls.create).toHaveLength(1);
      expect(calls.create[0]?.features.subscription_update?.products).toEqual([
        {
          product: 'prod_entrisa',
          prices: ['price_new_monthly', 'price_new_yearly'],
          adjustable_quantity: { enabled: true, minimum: 1 },
        },
      ]);
      expect(calls.create[0]?.metadata).toEqual({ purpose: MANAGE_PURPOSE });
      // The client can only list and create; the default is read, never written.
      expect(Object.keys(client).sort()).toEqual(['create', 'list']);
      expect(defaultConfiguration).toEqual(before);
    });

    it('skips one that lists the current prices and an old one too, or a third price', async () => {
      for (const prices of [
        ['price_new_monthly', 'price_new_yearly', 'price_old_yearly'],
        ['price_new_monthly'],
        ['price_new_monthly', 'price_old_yearly'],
      ]) {
        const near = configuration('bpc_near', {
          metadata: { purpose: MANAGE_PURPOSE },
          ...listing(prices),
        });
        const { client, calls } = fakeConfigurations([defaultConfiguration, near]);
        expect(await manageConfigurationResolver(client, quiet())(), prices.join()).toBe(
          'bpc_created_1',
        );
        expect(calls.create).toHaveLength(1);
      }
    });

    it('never reuses the default, even if it lists exactly the current prices', async () => {
      const current = {
        ...defaultConfiguration,
        metadata: { purpose: MANAGE_PURPOSE },
        ...listing(['price_new_monthly', 'price_new_yearly']),
      } as Stripe.BillingPortal.Configuration;
      const { client } = fakeConfigurations([current]);
      expect(await manageConfigurationResolver(client, quiet())()).toBe('bpc_created_1');
    });

    it('looks again when the current prices change', async () => {
      let prices = CURRENT;
      const { client, calls } = fakeConfigurations([defaultConfiguration]);
      const id = manageConfigurationResolver(client, {
        ...quiet(),
        currentPrices: () => Promise.resolve(prices),
      });
      expect(await id()).toBe('bpc_created_1');
      expect(await id()).toBe('bpc_created_1');
      expect(calls.list).toHaveLength(1);
      prices = { ...CURRENT, yearly: { ...CURRENT.yearly, id: 'price_newer_yearly' } };
      expect(await id()).toBe('bpc_created_2');
      expect(calls.list).toHaveLength(2);
      const products = calls.create[1]?.features.subscription_update?.products;
      expect(Array.isArray(products) ? products[0]?.prices : null).toEqual([
        'price_new_monthly',
        'price_newer_yearly',
      ]);
    });

    it('when the current prices cannot be had, opens the default and creates nothing', async () => {
      const { client, calls } = fakeConfigurations([defaultConfiguration]);
      const log = quiet();
      const id = manageConfigurationResolver(client, {
        ...log,
        currentPrices: () => Promise.reject(new Error('no active price has the lookup key x')),
      });
      expect(await id()).toBeNull();
      expect(calls.list).toEqual([]);
      expect(calls.create).toEqual([]);
      expect(log.errors[0]).toMatch(/using the default/);
    });
  });

  it('c) two calls at once create one configuration; a later call asks Stripe nothing', async () => {
    const { client, calls } = fakeConfigurations([defaultConfiguration]);
    const id = manageConfigurationResolver(client, quiet());
    expect(await Promise.all([id(), id()])).toEqual(['bpc_created_1', 'bpc_created_1']);
    expect(calls.list).toHaveLength(1);
    expect(calls.create).toHaveLength(1);
    expect(await id()).toBe('bpc_created_1');
    expect(calls.list).toHaveLength(1);
    expect(calls.create).toHaveLength(1);
  });

  it('d) a Stripe error on list or create falls back to the default, logs it, and is not remembered', async () => {
    for (const fail of [{ list: true }, { create: true }]) {
      const { client, calls } = fakeConfigurations([defaultConfiguration], fail);
      const log = quiet();
      const id = manageConfigurationResolver(client, log);
      expect(await id()).toBeNull();
      expect(log.errors).toHaveLength(1);
      expect(log.errors[0]).toMatch(/could not find or create the manage configuration/);
      expect(log.errors[0]).not.toMatch(/sk_|rk_/);
      // The portal still opens, on the account's default.
      const again = await id();
      const params = portalSessionParams({
        customerId: 'cus_1',
        returnUrl: 'https://app.entrisa.test/app/billing?returned=portal',
        ...(again ? { configuration: again } : {}),
      });
      expect(params).not.toHaveProperty('configuration');
      // Tried again each time: a failure is not cached.
      expect(calls.list).toHaveLength(2);
    }
  });

  it('e) the cancel flow never sends a configuration, even when one is given', () => {
    const params = portalSessionParams({
      customerId: 'cus_1',
      returnUrl: 'https://app.entrisa.test/app/billing',
      configuration: 'bpc_mine',
      flow: { type: 'cancel', subscriptionId: 'sub_1', returnUrl: 'https://app.entrisa.test/x' },
    });
    expect(params).not.toHaveProperty('configuration');
    expect(params.flow_data?.type).toBe('subscription_cancel');
  });

  it('f) the STRIPE_PORTAL_CONFIGURATION_MANAGE override wins and Stripe is not asked', async () => {
    const mine = configuration('bpc_mine', { metadata: { purpose: MANAGE_PURPOSE } });
    const { client, calls } = fakeConfigurations([defaultConfiguration, mine]);
    const id = manageConfigurationResolver(client, { ...quiet(), override: 'bpc_override' });
    expect(await id()).toBe('bpc_override');
    expect(calls.list).toEqual([]);
    expect(calls.create).toEqual([]);
  });

  it('never edits or deletes a portal configuration (the default is only a template)', async () => {
    for (const file of ['../../src/billing/portal-config.ts', '../../src/billing/provider.ts']) {
      const source = await readFile(new URL(file, import.meta.url), 'utf8');
      expect(source, file).not.toMatch(/configurations\.(update|del)\b/);
      expect(source, file).not.toMatch(/bpc_1Ukt/);
    }
  });
});

describe('g) keeping a plan, against Stripe', () => {
  const subscriptions = (sub: {
    status: string;
    cancel_at_period_end: boolean;
    cancel_at: number | null;
  }) => {
    const updates: Stripe.SubscriptionUpdateParams[] = [];
    return {
      updates,
      client: {
        retrieve: () => Promise.resolve(sub),
        update: (_id: string, params: Stripe.SubscriptionUpdateParams) => {
          updates.push(params);
          return Promise.resolve({});
        },
      },
    };
  };

  it('refuses a subscription that has ended, without writing', async () => {
    for (const status of ['canceled', 'incomplete_expired']) {
      const { client, updates } = subscriptions({
        status,
        cancel_at_period_end: true,
        cancel_at: 1_800_000_000,
      });
      await expect(resumeWith(client, 'sub_1')).rejects.toBeInstanceOf(PlanEndedError);
      expect(updates).toEqual([]);
    }
  });

  it('writes and answers true when a cancellation is scheduled; false and no write when not', async () => {
    const scheduled = subscriptions({
      status: 'trialing',
      cancel_at_period_end: false,
      cancel_at: 1_800_000_000,
    });
    expect(await resumeWith(scheduled.client, 'sub_1')).toBe(true);
    expect(scheduled.updates).toEqual([{ cancel_at: '' }]);
    const clear = subscriptions({ status: 'active', cancel_at_period_end: false, cancel_at: null });
    expect(await resumeWith(clear.client, 'sub_1')).toBe(false);
    expect(clear.updates).toEqual([]);
  });
});
