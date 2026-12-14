import { expect, it } from 'vitest';
import { paperFormSettings, parseConfig, ServerConfig } from '../../src/config.ts';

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

it('the old retention-coupon settings change nothing: the ids are in code and checked against Stripe (decision 0038)', () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@h/db',
    BILLING_PROVIDER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_x',
  };
  const without = parseConfig(ServerConfig, base);
  for (const value of ['entrisa_retention_1950_3mo', '']) {
    const withThem = parseConfig(ServerConfig, {
      ...base,
      STRIPE_COUPON_RETENTION_50: value,
      STRIPE_COUPON_RETENTION_FREE_MONTH: value,
    });
    expect(withThem).toEqual(without);
  }
});

it('billing needs only the key and the webhook secret; the old price-id settings change nothing (decision 0067)', async () => {
  const base = {
    DATABASE_URL: 'postgres://u:p@h/db',
    BILLING_PROVIDER: 'stripe',
    STRIPE_SECRET_KEY: 'sk_test_x',
    STRIPE_WEBHOOK_SECRET: 'whsec_x',
  };
  expect(() => parseConfig(ServerConfig, { ...base, STRIPE_WEBHOOK_SECRET: undefined })).toThrow(
    /STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET/,
  );
  const without = parseConfig(ServerConfig, base);
  for (const value of ['price_anything', 'not even a price id', '']) {
    const withThem = parseConfig(ServerConfig, {
      ...base,
      STRIPE_PRICE_MONTHLY: value,
      STRIPE_PRICE_YEARLY: value,
    });
    // Starts either way, and the parsed settings are the same: nothing can read them.
    expect(withThem).toEqual(without);
    expect(withThem).not.toHaveProperty('STRIPE_PRICE_MONTHLY');
    expect(withThem).not.toHaveProperty('STRIPE_PRICE_YEARLY');
  }
  // And no code reads them from the environment directly.
  const { readdir, readFile } = await import('node:fs/promises');
  const src = new URL('../../src/', import.meta.url);
  const files = (await readdir(src, { recursive: true })).filter((f) => f.endsWith('.ts'));
  for (const file of files) {
    const text = await readFile(new URL(file, src), 'utf8');
    const code = text.replace(/\/\/.*$/gm, '');
    expect(code, file).not.toMatch(/STRIPE_PRICE_(MONTHLY|YEARLY)/);
  }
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

it('the paper-form drafts switch (decision 0076): off by default, needs a key and model, never the fake in production', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db' };
  expect(paperFormSettings(parseConfig(ServerConfig, base))).toBeNull();
  // A key alone does not switch it on.
  expect(
    paperFormSettings(
      parseConfig(ServerConfig, { ...base, ANTHROPIC_API_KEY: 'k', PAPER_FORM_MODEL: 'm' }),
    ),
  ).toBeNull();
  expect(() => parseConfig(ServerConfig, { ...base, PAPER_FORM_DRAFTS: 'true' })).toThrow(
    /ANTHROPIC_API_KEY and PAPER_FORM_MODEL/,
  );
  expect(() =>
    parseConfig(ServerConfig, { ...base, PAPER_FORM_DRAFTS: 'true', ANTHROPIC_API_KEY: 'k' }),
  ).toThrow(/PAPER_FORM_MODEL/);
  expect(
    paperFormSettings(
      parseConfig(ServerConfig, {
        ...base,
        PAPER_FORM_DRAFTS: 'true',
        ANTHROPIC_API_KEY: 'k',
        PAPER_FORM_MODEL: 'm',
      }),
    ),
  ).toEqual({ provider: 'anthropic', apiKey: 'k', model: 'm' });
  expect(
    paperFormSettings(
      parseConfig(ServerConfig, {
        ...base,
        PAPER_FORM_DRAFTS: 'true',
        PAPER_FORM_PROVIDER: 'fake',
      }),
    ),
  ).toEqual({ provider: 'fake' });
  expect(() =>
    parseConfig(ServerConfig, {
      ...base,
      NODE_ENV: 'production',
      PAPER_FORM_DRAFTS: 'true',
      PAPER_FORM_PROVIDER: 'fake',
    }),
  ).toThrow(/never production/);
});
