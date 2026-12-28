import { expect, it } from 'vitest';
import { aiSettings, paperFormSettings, parseConfig, ServerConfig } from '../../src/config.ts';

/** Production refuses the log transport (decision 0123): a real one, with made-up settings. */
const EMAIL_FOR_PRODUCTION = {
  EMAIL_TRANSPORT: 'resend',
  RESEND_API_KEY: 're_fake_not_real',
  EMAIL_FROM: 'x@entrisa.com',
};

// A stand-in, at least 32 characters: production needs one (decision 0126).
const LINK_SECRET = { BOOKING_LINK_SECRET: 'test-only-booking-link-secret-0123456789' };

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

it('booking links (decision 0126): production refuses to start without BOOKING_LINK_SECRET, which is never short and never echoed', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db', ...EMAIL_FOR_PRODUCTION };
  const parse = (env: Record<string, string>) => parseConfig(ServerConfig, { ...base, ...env });
  expect(() => parse({ NODE_ENV: 'production' })).toThrow(/BOOKING_LINK_SECRET is required/);
  expect(() => parse({ NODE_ENV: 'production', BOOKING_LINK_SECRET: '' })).toThrow(
    /BOOKING_LINK_SECRET/,
  );
  const short = 'too-short-secret';
  let message = '';
  try {
    parse({ NODE_ENV: 'production', BOOKING_LINK_SECRET: short });
  } catch (err) {
    message = String(err);
  }
  expect(message).toMatch(/BOOKING_LINK_SECRET/);
  expect(message).not.toContain(short);
  expect(parse({ NODE_ENV: 'production', ...LINK_SECRET }).BOOKING_LINK_SECRET).toBe(
    LINK_SECRET.BOOKING_LINK_SECRET,
  );
  // Outside production it may be unset: the server uses its development value.
  expect(parse({}).BOOKING_LINK_SECRET).toBeUndefined();
});

it('paper-form drafts (decision 0083): on exactly when ANTHROPIC_API_KEY is set; PAPER_FORM_DRAFTS can only turn it off; never the fake in production', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db', ...EMAIL_FOR_PRODUCTION, ...LINK_SECRET };
  const settings = (env: Record<string, string>) =>
    paperFormSettings(parseConfig(ServerConfig, { ...base, ...env }));
  // No key: off, whatever else is set.
  expect(settings({})).toBeNull();
  expect(settings({ ANTHROPIC_API_KEY: '' })).toBeNull();
  expect(settings({ PAPER_FORM_DRAFTS: 'true', PAPER_FORM_MODEL: 'm' })).toBeNull();
  expect(settings({ PAPER_FORM_PROVIDER: 'fake' })).toBeNull();
  // The key alone turns it on, with the default model, in production too.
  expect(settings({ ANTHROPIC_API_KEY: 'k' })).toEqual({
    provider: 'anthropic',
    apiKey: 'k',
    model: 'claude-opus-5-5',
  });
  expect(settings({ ANTHROPIC_API_KEY: 'k', NODE_ENV: 'production' })).not.toBeNull();
  expect(settings({ ANTHROPIC_API_KEY: 'k', PAPER_FORM_MODEL: 'm' })).toMatchObject({ model: 'm' });
  // The override only turns it off.
  expect(settings({ ANTHROPIC_API_KEY: 'k', PAPER_FORM_DRAFTS: 'false' })).toBeNull();
  // The fake needs a stand-in key too, and never runs in production.
  expect(settings({ ANTHROPIC_API_KEY: 'fake-key', PAPER_FORM_PROVIDER: 'fake' })).toEqual({
    provider: 'fake',
  });
  expect(() =>
    parseConfig(ServerConfig, {
      ...base,
      NODE_ENV: 'production',
      ANTHROPIC_API_KEY: 'fake-key',
      PAPER_FORM_PROVIDER: 'fake',
    }),
  ).toThrow(/never production/);
});

it('AI reading (decision 0108): on exactly when ANTHROPIC_API_KEY is set; AI_FEATURES=false turns it off and nothing else; never the fake in production', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db', ...EMAIL_FOR_PRODUCTION, ...LINK_SECRET };
  const parse = (env: Record<string, string>) => parseConfig(ServerConfig, { ...base, ...env });
  const settings = (env: Record<string, string>) => aiSettings(parse(env));
  // No key: off, whatever else is set. Nothing is built that could send.
  expect(settings({})).toBeNull();
  expect(settings({ ANTHROPIC_API_KEY: '' })).toBeNull();
  expect(settings({ ANTHROPIC_API_KEY: '   ' })).toBeNull();
  expect(settings({ AI_FEATURES: 'true', AI_PROVIDER: 'fake' })).toBeNull();
  // The key alone turns it on, with the default model and caps, in production too.
  expect(settings({ ANTHROPIC_API_KEY: 'k', NODE_ENV: 'production' })).toEqual({
    provider: 'anthropic',
    apiKey: 'k',
    model: 'claude-sonnet-5-5',
    timeoutMs: 60_000,
    caps: {
      coi_reading: { day: 50, month: 500 },
      paper_sheet_reading: { day: 20, month: 200 },
    },
  });
  // The override turns AI reading off, and leaves paper-form drafts as they are.
  const off = parse({ ANTHROPIC_API_KEY: 'k', AI_FEATURES: 'false' });
  expect(aiSettings(off)).toBeNull();
  expect(paperFormSettings(off)).toEqual(paperFormSettings(parse({ ANTHROPIC_API_KEY: 'k' })));
  // ...and PAPER_FORM_DRAFTS=false leaves AI reading on.
  expect(settings({ ANTHROPIC_API_KEY: 'k', PAPER_FORM_DRAFTS: 'false' })).not.toBeNull();
  // The model and caps are settings.
  expect(
    settings({
      ANTHROPIC_API_KEY: 'k',
      AI_VISION_MODEL: 'claude-sonnet-5',
      AI_COI_PER_DAY: '5',
      AI_COI_PER_MONTH: '60',
      AI_PAPER_SHEET_PER_DAY: '0',
      AI_PAPER_SHEET_PER_MONTH: '7',
    }),
  ).toMatchObject({
    model: 'claude-sonnet-5',
    caps: { coi_reading: { day: 5, month: 60 }, paper_sheet_reading: { day: 0, month: 7 } },
  });
  // Never a Covered Model.
  for (const model of ['claude-fable-5-2', 'claude-mythos-5-2', 'Claude-Fable-5'])
    expect(() => parse({ ANTHROPIC_API_KEY: 'k', AI_VISION_MODEL: model })).toThrow(
      /AI_VISION_MODEL/,
    );
  // The fake needs a stand-in key too, and never runs in production.
  expect(settings({ ANTHROPIC_API_KEY: 'fake-key', AI_PROVIDER: 'fake' })).toMatchObject({
    provider: 'fake',
  });
  expect(() =>
    parse({ NODE_ENV: 'production', ANTHROPIC_API_KEY: 'fake-key', AI_PROVIDER: 'fake' }),
  ).toThrow(/never production/);
});

it('refuses to start in production with the log email transport, which would keep sign-in links on the server (decision 0123)', () => {
  const base = { DATABASE_URL: 'postgres://u:p@h/db', NODE_ENV: 'production', ...LINK_SECRET };
  expect(() => parseConfig(ServerConfig, base)).toThrow(/EMAIL_TRANSPORT=log/);
  expect(() => parseConfig(ServerConfig, { ...base, EMAIL_TRANSPORT: 'log' })).toThrow(
    /EMAIL_TRANSPORT=log/,
  );
  expect(() =>
    parseConfig(ServerConfig, {
      ...base,
      EMAIL_TRANSPORT: 'file',
      EMAIL_OUTBOX_FILE: '/tmp/outbox.jsonl',
    }),
  ).toThrow(/EMAIL_TRANSPORT=file are for development and tests, not for NODE_ENV=production/);
  expect(
    parseConfig(ServerConfig, {
      ...base,
      EMAIL_TRANSPORT: 'resend',
      RESEND_API_KEY: 're_fake_not_real',
      EMAIL_FROM: 'x@entrisa.com',
    }).EMAIL_TRANSPORT,
  ).toBe('resend');
  // Development keeps its default.
  expect(parseConfig(ServerConfig, { DATABASE_URL: 'postgres://u:p@h/db' }).EMAIL_TRANSPORT).toBe(
    'log',
  );
});
