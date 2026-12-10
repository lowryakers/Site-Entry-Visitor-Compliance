import { expect, it } from 'vitest';
import { parseConfig, ServerConfig } from '../../src/config.ts';

it('refuses to start without a database URL, naming the setting', () => {
  expect(() => parseConfig(ServerConfig, {})).toThrow(/DATABASE_URL/);
});

it('refuses a database URL that is not postgres', () => {
  expect(() => parseConfig(ServerConfig, { DATABASE_URL: 'mysql://x' })).toThrow(/postgres/);
});

it('applies defaults for everything optional', () => {
  const c = parseConfig(ServerConfig, { DATABASE_URL: 'postgres://u:p@h/db' });
  expect(c).toMatchObject({ PORT: 3000, NODE_ENV: 'development', LOG_LEVEL: 'info' });
});

it('trusts the proxy only when told to', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db' };
  expect(parseConfig(ServerConfig, base).TRUST_PROXY).toBe(false);
  expect(parseConfig(ServerConfig, { ...base, TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(true);
  expect(() => parseConfig(ServerConfig, { ...base, TRUST_PROXY: 'yes' })).toThrow(/TRUST_PROXY/);
});

it('refuses to start with Resend chosen but no key, naming the setting', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db', EMAIL_FROM: 'x@entrisa.com' };
  expect(() => parseConfig(ServerConfig, { ...base, EMAIL_TRANSPORT: 'resend' })).toThrow(
    /RESEND_API_KEY/,
  );
  expect(
    parseConfig(ServerConfig, { ...base, EMAIL_TRANSPORT: 'resend', RESEND_API_KEY: 're_x' })
      .EMAIL_TRANSPORT,
  ).toBe('resend');
});

it('reads the retention coupons as optional, and refuses an empty one', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db' };
  const absent = parseConfig(ServerConfig, base);
  expect(absent.STRIPE_COUPON_RETENTION_50).toBeUndefined();
  expect(absent.STRIPE_COUPON_RETENTION_FREE_MONTH).toBeUndefined();
  const present = parseConfig(ServerConfig, {
    ...base,
    STRIPE_COUPON_RETENTION_50: 'entrisa_retention_50_3mo',
    STRIPE_COUPON_RETENTION_FREE_MONTH: 'entrisa_retention_1mo_free',
  });
  expect(present).toMatchObject({
    STRIPE_COUPON_RETENTION_50: 'entrisa_retention_50_3mo',
    STRIPE_COUPON_RETENTION_FREE_MONTH: 'entrisa_retention_1mo_free',
  });
  expect(() => parseConfig(ServerConfig, { ...base, STRIPE_COUPON_RETENTION_50: '' })).toThrow(
    /STRIPE_COUPON_RETENTION_50/,
  );
  expect(() =>
    parseConfig(ServerConfig, { ...base, STRIPE_COUPON_RETENTION_FREE_MONTH: '' }),
  ).toThrow(/STRIPE_COUPON_RETENTION_FREE_MONTH/);
  // Billing on without them still starts: the offers are simply not made.
  expect(
    parseConfig(ServerConfig, {
      ...base,
      BILLING_PROVIDER: 'stripe',
      STRIPE_SECRET_KEY: 'sk_test_x',
      STRIPE_WEBHOOK_SECRET: 'whsec_x',
      STRIPE_PRICE_MONTHLY: 'price_m',
      STRIPE_PRICE_YEARLY: 'price_y',
    }).BILLING_PROVIDER,
  ).toBe('stripe');
});

it('reads the manage portal configuration as an optional bpc_ id', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db' };
  expect(parseConfig(ServerConfig, base).STRIPE_PORTAL_CONFIGURATION_MANAGE).toBeUndefined();
  expect(
    parseConfig(ServerConfig, { ...base, STRIPE_PORTAL_CONFIGURATION_MANAGE: 'bpc_123' })
      .STRIPE_PORTAL_CONFIGURATION_MANAGE,
  ).toBe('bpc_123');
  expect(() =>
    parseConfig(ServerConfig, { ...base, STRIPE_PORTAL_CONFIGURATION_MANAGE: 'cus_123' }),
  ).toThrow(/STRIPE_PORTAL_CONFIGURATION_MANAGE/);
});
