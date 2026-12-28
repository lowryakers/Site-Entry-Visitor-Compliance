// Every setting the app reads, validated once at start-up. A missing or malformed
// value stops the process with a message naming it, instead of surfacing later
// as an odd failure deep inside a request.
import { z } from 'zod';
import { AI_CAP_DEFAULTS, type AiCaps } from './ai/caps.ts';
import { COVERED_MODEL, DEFAULT_AI_VISION_MODEL } from './ai/models.ts';

const postgresUrl = z
  .string()
  .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgres:// connection URL');

const flag = z
  .enum(['true', 'false'])
  .default('false')
  .transform((v) => v === 'true');

/** The bucket's settings (decision 0058): all of them, or none. */
export const S3_NAMES = [
  'S3_ENDPOINT',
  'S3_BUCKET',
  'S3_ACCESS_KEY_ID',
  'S3_SECRET_ACCESS_KEY',
  'S3_REGION',
] as const;

export const ServerConfig = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    // All IPv4 interfaces: works on every host. Set '::' only where IPv6 exists
    // and something must reach the app over a private IPv6 network.
    HOST: z.string().default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    /** New customers an hour, all together, before sign-up answers 429 (the Dec 11 audit). */
    SIGNUP_MAX_PER_HOUR: z.coerce.number().int().min(1).max(1000).default(30),
    /** Documents one customer's visitors may upload in a day at sign-in (the Dec 11 audit). */
    DOCUMENTS_MAX_PER_DAY: z.coerce.number().int().min(1).max(100_000).default(300),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    /** The runtime role. Row-level security applies to everything it does. */
    DATABASE_URL: postgresUrl,
    /** Set true behind the host's proxy, so rate limits see each visitor's own address. */
    TRUST_PROXY: flag,
    /** The address people use, e.g. https://site-entry.up.railway.app. Links in emails point here. */
    PUBLIC_URL: z.url().default('http://localhost:5173'),
    /**
     * Where emails go: 'log' (which template to which domain, nothing more) or
     * 'file' (each email whole, to EMAIL_OUTBOX_FILE) in development and tests;
     * 'postmark' or 'resend'. Neither 'log' nor 'file' in production (decision 0123).
     */
    EMAIL_TRANSPORT: z.enum(['log', 'file', 'postmark', 'resend']).default('log'),
    /** With EMAIL_TRANSPORT=file: the local file each email is appended to. */
    EMAIL_OUTBOX_FILE: z.string().min(1).optional(),
    POSTMARK_SERVER_TOKEN: z.string().min(1).optional(),
    RESEND_API_KEY: z.string().min(1).optional(),
    /** The sender, e.g. "Entrisa <hello@entrisa.com>". Required with Postmark or Resend. */
    EMAIL_FROM: z.string().min(1).optional(),
    /** Offer draft industry packs at sign-up. Development and staging only. */
    ALLOW_DRAFT_PACKS: flag,
    /** 'none' (QR codes always live) or 'stripe'. */
    BILLING_PROVIDER: z.enum(['none', 'stripe']).default('none'),
    STRIPE_SECRET_KEY: z.string().min(1).optional(),
    STRIPE_WEBHOOK_SECRET: z.string().min(1).optional(),
    // STRIPE_PRICE_MONTHLY and STRIPE_PRICE_YEARLY are no longer read: checkout
    // finds each price by its lookup key and checks it against PRICES
    // (decision 0067). Set or not, they change nothing.
    // STRIPE_COUPON_RETENTION_50 and STRIPE_COUPON_RETENTION_FREE_MONTH are no
    // longer read: the retention coupons' ids are in billing/retention.ts and
    // checked against Stripe at start-up (decision 0038).
    // The "manage" portal configuration, without Stripe's own Cancel (decision 0041).
    // Optional override: missing means the app finds or creates its own.
    STRIPE_PORTAL_CONFIGURATION_MANAGE: z.string().startsWith('bpc_').optional(),
    // ── Lead follow-up (decision 0023). All off by default. ──
    /** Master switch for capturing leads at sign-up, scheduling and sending. */
    LEADS_ENABLED: flag,
    /** Appointment scheduling (decision 0047). Off: every booking route and screen is a 404. */
    SCHEDULING_ENABLED: flag,
    /**
     * The live "try a check-in" demo (decision 0049): a made-up site anyone can
     * sign in at. Off: /try is the ordinary 404, the home page shows no demo,
     * and the demo's entry token answers 404.
     */
    DEMO_ENABLED: flag,
    /** Show the optional mobile number and consent box at sign-up. */
    LEADS_PHONE_CAPTURE: flag,
    /** A lead's personal data is deleted this many days after sign-up. */
    LEADS_RETENTION_DAYS: z.coerce.number().int().min(30).max(3650).default(365),
    /** dry-run: rendered, logged and recorded, nothing sent. live: sent. */
    LEADS_EMAIL_MODE: z.enum(['dry-run', 'live']).default('dry-run'),
    /** The follow-up path, separate from transactional email. */
    LEADS_EMAIL_PROVIDER: z.enum(['log', 'resend', 'postmark']).default('log'),
    LEADS_FROM_EMAIL: z.string().min(3).default('Lowry at Entrisa <hello@entrisa.com>'),
    /** Where replies go. Defaults to EMAIL_FROM's address, never a no-reply sender. */
    LEADS_REPLY_TO: z.string().min(3).optional(),
    /** Postmark only: the Broadcast message stream. */
    LEADS_EMAIL_STREAM: z.string().min(1).default('broadcast'),
    /** Signs unsubscribe links. Required to send for real. */
    LEADS_SIGNING_SECRET: z.string().min(32).optional(),
    /** Turns on the inbound reply webhook. Unset: it answers 404. */
    LEADS_INBOUND_SECRET: z.string().min(24).optional(),
    /** The one text after sign-up. */
    LEADS_SMS_ENABLED: flag,
    /** log (dry run: nothing sent) or twilio. */
    SMS_PROVIDER: z.enum(['log', 'twilio']).default('log'),
    TWILIO_ACCOUNT_SID: z.string().min(1).optional(),
    TWILIO_AUTH_TOKEN: z.string().min(1).optional(),
    TWILIO_MESSAGING_SERVICE_SID: z.string().min(1).optional(),
    /** The provider answers STOP and HELP itself, so we do not answer twice. */
    SMS_PROVIDER_HANDLES_KEYWORDS: flag,
    // ── The private file bucket (decision 0058). All five or none: none keeps
    // files in Postgres (development, tests, CI). Values are never logged. ──
    /** The S3-compatible endpoint, e.g. https://storage.example.com. */
    S3_ENDPOINT: z.url().optional(),
    S3_BUCKET: z
      .string()
      .regex(/^[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/, 'must be a bucket name')
      .optional(),
    S3_ACCESS_KEY_ID: z.string().min(1).optional(),
    S3_SECRET_ACCESS_KEY: z.string().min(1).optional(),
    S3_REGION: z.string().min(1).optional(),
    /** Development and tests only (a local MinIO): the bucket in the path, not the host. */
    S3_FORCE_PATH_STYLE: flag,
    /** The nightly orphan sweep only logs counts and deletes nothing. */
    STORAGE_SWEEP_DRY_RUN: flag,
    /** More origins the bucket accepts browser uploads from (comma-separated), besides PUBLIC_URL's. */
    CORS_EXTRA_ORIGINS: z.string().optional(),
    // ── Draft a setup from the paper form (decision 0083). On wherever
    // ANTHROPIC_API_KEY is set; hidden (every route and screen a 404) without it. ──
    /** Anthropic's API key: set, the feature is on. Never logged; never in the repository. */
    ANTHROPIC_API_KEY: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().min(1).optional(),
    ),
    /** An override that only turns it off: 'false' hides it even with the key. Not needed to turn it on. */
    PAPER_FORM_DRAFTS: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /** Who reads the form: Anthropic's Messages API, or the fake (development and tests only). */
    PAPER_FORM_PROVIDER: z.enum(['anthropic', 'fake']).default('anthropic'),
    /** The model that reads it: a current Claude model ID, replaceable without a release. */
    PAPER_FORM_MODEL: z.string().trim().min(1).default('claude-opus-5-5'),
    // ── AI reading for the site (decision 0108): certificates of insurance and
    // old paper sign-in sheets. On wherever ANTHROPIC_API_KEY is set; off (every
    // route a 404, every button hidden, nothing sent) without it. ──
    /** An override that only turns them off: 'false' hides both even with the key. Paper-form drafts keep PAPER_FORM_DRAFTS. */
    AI_FEATURES: z
      .enum(['true', 'false'])
      .default('true')
      .transform((v) => v === 'true'),
    /** Who reads: Anthropic's Messages API, or the fake (development and tests only). */
    AI_PROVIDER: z.enum(['anthropic', 'fake']).default('anthropic'),
    /** The model that reads documents and photos: a current Claude Sonnet ID, replaceable without a release. */
    AI_VISION_MODEL: z
      .string()
      .trim()
      .min(1)
      .default(DEFAULT_AI_VISION_MODEL)
      .refine((m) => !COVERED_MODEL.test(m), 'must not be a Covered Model (Fable or Mythos)'),
    /** How long one reading may take before the person enters it themselves. */
    AI_READ_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(300_000).default(60_000),
    /** Silent caps per location (decision 0108): readings a day and a month, in the site's time zone. 0 never reads. */
    AI_COI_PER_DAY: z.coerce
      .number()
      .int()
      .min(0)
      .max(100_000)
      .default(AI_CAP_DEFAULTS.coi_reading.day),
    AI_COI_PER_MONTH: z.coerce
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .default(AI_CAP_DEFAULTS.coi_reading.month),
    AI_PAPER_SHEET_PER_DAY: z.coerce
      .number()
      .int()
      .min(0)
      .max(100_000)
      .default(AI_CAP_DEFAULTS.paper_sheet_reading.day),
    AI_PAPER_SHEET_PER_MONTH: z.coerce
      .number()
      .int()
      .min(0)
      .max(1_000_000)
      .default(AI_CAP_DEFAULTS.paper_sheet_reading.month),
    // ── The in-app request for a G2 review (decision 0064). Off unless both are set. ──
    /** Show the owner's review banner. Off: nothing renders, and its routes answer 404. */
    REVIEW_ASK_ENABLED: flag,
    /** The G2 listing the banner opens. https only; empty or unset keeps the banner off. */
    REVIEW_ASK_URL: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.url({ protocol: /^https$/, error: 'must be an https:// address' }).optional(),
    ),
    // ── The sign-in webhook (decision 0077). Unset: off, nothing in Setup. ──
    /**
     * 32 random bytes, base64 (openssl rand -base64 32). Encrypts each site's
     * webhook signing secret at rest. Changing it makes every saved secret
     * unreadable: sites then save their address again for a new one.
     */
    WEBHOOK_SECRET_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded')
      .optional(),
    // ── Booking links on a resend (decision 0126). Required in production. ──
    /**
     * At least 32 random characters (openssl rand -base64 32). A booking's
     * manage and details links are an HMAC of the resend key and the booking's
     * id under it, so a resend can show them again while only their hashes are
     * stored. Changing it means a resend sent before the change is refused
     * (409) instead of shown links that no longer work; the links already sent
     * keep working. Never logged.
     */
    BOOKING_LINK_SECRET: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().min(32, 'must be at least 32 characters').optional(),
    ),
    // ── Chat host alerts (decision 0113). Unset: off, nothing in Setup. ──
    /**
     * 32 random bytes, base64 (openssl rand -base64 32). Encrypts each site's
     * Slack, Teams and Google Chat address at rest. Its own key, not
     * WEBHOOK_SECRET_KEY. Changing it makes every saved address unreadable:
     * sites then connect again.
     */
    CHAT_ALERTS_KEY: z
      .string()
      .refine((v) => Buffer.from(v, 'base64').length === 32, 'must be 32 bytes, base64-encoded')
      .optional(),
    /** The Entrisa Slack app's id and secret: "Connect Slack" shows only with both (and CHAT_ALERTS_KEY). */
    SLACK_CLIENT_ID: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().optional(),
    ),
    SLACK_CLIENT_SECRET: z.preprocess(
      (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
      z.string().optional(),
    ),
  })
  .superRefine((c, ctx) => {
    // All or none, and the message names what is missing, never a value.
    const missing = S3_NAMES.filter((name) => c[name] === undefined);
    if (missing.length > 0 && missing.length < S3_NAMES.length)
      ctx.addIssue({
        code: 'custom',
        path: [missing[0] ?? 'S3_BUCKET'],
        message: `The file bucket needs all of ${S3_NAMES.join(', ')} or none of them. Missing: ${missing.join(', ')}`,
      });
  })
  .refine((c) => !(c.PAPER_FORM_PROVIDER === 'fake' && c.NODE_ENV === 'production'), {
    error: 'PAPER_FORM_PROVIDER=fake is for development and tests, never production',
    path: ['PAPER_FORM_PROVIDER'],
  })
  .refine((c) => c.NODE_ENV !== 'production' || c.BOOKING_LINK_SECRET !== undefined, {
    error: 'BOOKING_LINK_SECRET is required in production (decision 0126)',
    path: ['BOOKING_LINK_SECRET'],
  })
  .refine((c) => !(c.AI_PROVIDER === 'fake' && c.NODE_ENV === 'production'), {
    error: 'AI_PROVIDER=fake is for development and tests, never production',
    path: ['AI_PROVIDER'],
  })
  .refine(
    (c) => c.BILLING_PROVIDER !== 'stripe' || (c.STRIPE_SECRET_KEY && c.STRIPE_WEBHOOK_SECRET),
    {
      error: 'BILLING_PROVIDER=stripe needs STRIPE_SECRET_KEY and STRIPE_WEBHOOK_SECRET',
      path: ['BILLING_PROVIDER'],
    },
  )
  // A sign-in link is a session: in production it is emailed, never kept on
  // the server (decision 0123).
  .refine(
    (c) =>
      !(
        c.NODE_ENV === 'production' &&
        (c.EMAIL_TRANSPORT === 'log' || c.EMAIL_TRANSPORT === 'file')
      ),
    {
      error:
        'EMAIL_TRANSPORT=log and EMAIL_TRANSPORT=file are for development and tests, not for NODE_ENV=production: set EMAIL_TRANSPORT=resend (or postmark)',
      path: ['EMAIL_TRANSPORT'],
    },
  )
  .refine((c) => c.EMAIL_TRANSPORT !== 'file' || c.EMAIL_OUTBOX_FILE, {
    error: 'EMAIL_TRANSPORT=file needs EMAIL_OUTBOX_FILE',
    path: ['EMAIL_TRANSPORT'],
  })
  .refine((c) => c.EMAIL_TRANSPORT !== 'postmark' || (c.POSTMARK_SERVER_TOKEN && c.EMAIL_FROM), {
    error: 'EMAIL_TRANSPORT=postmark needs POSTMARK_SERVER_TOKEN and EMAIL_FROM',
    path: ['EMAIL_TRANSPORT'],
  })
  .refine((c) => c.EMAIL_TRANSPORT !== 'resend' || (c.RESEND_API_KEY && c.EMAIL_FROM), {
    error: 'EMAIL_TRANSPORT=resend needs RESEND_API_KEY and EMAIL_FROM',
    path: ['EMAIL_TRANSPORT'],
  })
  .refine((c) => c.LEADS_EMAIL_MODE !== 'live' || c.LEADS_ENABLED, {
    error: 'LEADS_EMAIL_MODE=live needs LEADS_ENABLED=true',
    path: ['LEADS_EMAIL_MODE'],
  })
  .refine((c) => c.LEADS_EMAIL_MODE !== 'live' || c.LEADS_EMAIL_PROVIDER !== 'log', {
    error: 'LEADS_EMAIL_MODE=live needs LEADS_EMAIL_PROVIDER=resend or postmark',
    path: ['LEADS_EMAIL_PROVIDER'],
  })
  .refine((c) => c.LEADS_EMAIL_MODE !== 'live' || c.LEADS_SIGNING_SECRET, {
    error:
      'LEADS_EMAIL_MODE=live needs LEADS_SIGNING_SECRET (32+ characters) for unsubscribe links',
    path: ['LEADS_SIGNING_SECRET'],
  })
  .refine(
    (c) => c.LEADS_EMAIL_MODE !== 'live' || c.LEADS_EMAIL_PROVIDER !== 'resend' || c.RESEND_API_KEY,
    { error: 'LEADS_EMAIL_PROVIDER=resend needs RESEND_API_KEY', path: ['LEADS_EMAIL_PROVIDER'] },
  )
  .refine(
    (c) =>
      c.LEADS_EMAIL_MODE !== 'live' ||
      c.LEADS_EMAIL_PROVIDER !== 'postmark' ||
      c.POSTMARK_SERVER_TOKEN,
    {
      error: 'LEADS_EMAIL_PROVIDER=postmark needs POSTMARK_SERVER_TOKEN',
      path: ['LEADS_EMAIL_PROVIDER'],
    },
  )
  .refine((c) => !c.LEADS_SMS_ENABLED || c.LEADS_ENABLED, {
    error: 'LEADS_SMS_ENABLED=true needs LEADS_ENABLED=true',
    path: ['LEADS_SMS_ENABLED'],
  })
  .refine(
    (c) =>
      !(c.LEADS_SMS_ENABLED || c.SMS_PROVIDER === 'twilio') ||
      (c.TWILIO_ACCOUNT_SID && c.TWILIO_AUTH_TOKEN && c.TWILIO_MESSAGING_SERVICE_SID),
    {
      error:
        'LEADS_SMS_ENABLED=true and SMS_PROVIDER=twilio need TWILIO_ACCOUNT_SID, TWILIO_AUTH_TOKEN and TWILIO_MESSAGING_SERVICE_SID',
      path: ['LEADS_SMS_ENABLED'],
    },
  );
export type ServerConfig = z.infer<typeof ServerConfig>;

/** The bucket's settings when all five are set; null when none are (files stay in Postgres). */
export function s3Settings(c: ServerConfig) {
  if (
    !c.S3_ENDPOINT ||
    !c.S3_BUCKET ||
    !c.S3_ACCESS_KEY_ID ||
    !c.S3_SECRET_ACCESS_KEY ||
    !c.S3_REGION
  )
    return null;
  return {
    endpoint: c.S3_ENDPOINT,
    bucket: c.S3_BUCKET,
    accessKeyId: c.S3_ACCESS_KEY_ID,
    secretAccessKey: c.S3_SECRET_ACCESS_KEY,
    region: c.S3_REGION,
    forcePathStyle: c.S3_FORCE_PATH_STYLE,
  };
}

/**
 * The review banner's settings (decision 0064): its URL when the flag is on and
 * the listing exists; null otherwise, and then nothing renders.
 */
export function reviewAskSettings(c: ServerConfig): { url: string } | null {
  return c.REVIEW_ASK_ENABLED && c.REVIEW_ASK_URL ? { url: c.REVIEW_ASK_URL } : null;
}

/**
 * The paper-form reader's settings (decision 0083): on when ANTHROPIC_API_KEY
 * is set (the fake, in development and tests, needs a stand-in value too, so
 * "on" means the same everywhere), unless PAPER_FORM_DRAFTS=false. Null is off:
 * every route and screen for it is a 404.
 */
export function paperFormSettings(
  c: ServerConfig,
): { provider: 'fake' } | { provider: 'anthropic'; apiKey: string; model: string } | null {
  if (!c.PAPER_FORM_DRAFTS || !c.ANTHROPIC_API_KEY) return null;
  if (c.PAPER_FORM_PROVIDER === 'fake') return { provider: 'fake' };
  return { provider: 'anthropic', apiKey: c.ANTHROPIC_API_KEY, model: c.PAPER_FORM_MODEL };
}

/** What every AI reading needs, whichever reader does it (decision 0108). */
export interface AiCommonSettings {
  model: string;
  timeoutMs: number;
  caps: AiCaps;
}

/**
 * AI reading's settings (decision 0108): on when ANTHROPIC_API_KEY is set
 * (the fake needs a stand-in value too, as paper-form drafts do), unless
 * AI_FEATURES=false. Null is off: every route a 404, every button hidden,
 * nothing sent anywhere. Paper-form drafts are separate (paperFormSettings).
 */
export function aiSettings(
  c: ServerConfig,
):
  | (AiCommonSettings & { provider: 'fake' })
  | (AiCommonSettings & { provider: 'anthropic'; apiKey: string })
  | null {
  if (!c.AI_FEATURES || !c.ANTHROPIC_API_KEY) return null;
  const common: AiCommonSettings = {
    model: c.AI_VISION_MODEL,
    timeoutMs: c.AI_READ_TIMEOUT_MS,
    caps: {
      coi_reading: { day: c.AI_COI_PER_DAY, month: c.AI_COI_PER_MONTH },
      paper_sheet_reading: { day: c.AI_PAPER_SHEET_PER_DAY, month: c.AI_PAPER_SHEET_PER_MONTH },
    },
  };
  if (c.AI_PROVIDER === 'fake') return { provider: 'fake', ...common };
  return { provider: 'anthropic', apiKey: c.ANTHROPIC_API_KEY, ...common };
}

export const MigrationConfig = z.object({
  /** The owner role. Used only to run migrations. */
  MIGRATION_DATABASE_URL: postgresUrl,
});

export const ProvisionConfig = MigrationConfig.extend({
  DATABASE_URL: postgresUrl,
  /** An administrator connection, used only to create roles and the database. */
  DATABASE_ADMIN_URL: postgresUrl,
});

export function parseConfig<T extends z.ZodType>(
  schema: T,
  env: NodeJS.ProcessEnv = process.env,
): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
