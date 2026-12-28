import { TRIAL_DAYS } from '@app/shared';
import { stripeProvider } from './billing/provider.ts';
import { checkRetentionCoupons, NO_COUPONS, type RetentionCoupons } from './billing/retention.ts';
import {
  paperFormSettings,
  aiSettings,
  parseConfig,
  reviewAskSettings,
  s3Settings,
  ServerConfig,
} from './config.ts';
import { anthropicReader } from './paper-forms/anthropic.ts';
import { anthropicAiReader } from './ai/anthropic.ts';
import { fakeAiReader } from './ai/reader.ts';
import { createAiService, type AiLog, type AiService } from './ai/service.ts';
import { fakeReader } from './paper-forms/reader.ts';
import { createDatabase } from './db/database.ts';
import { withBrandedHtml } from './email/html.ts';
import {
  fileTransport,
  logTransport,
  postmarkTransport,
  resendTransport,
} from './email/transport.ts';
import { startJobs, type Jobs } from './jobs.ts';
import {
  addressOf,
  logLeadTransport,
  postmarkLeadTransport,
  resendLeadTransport,
} from './leads/email-transport.ts';
import { leadSender } from './leads/senders.ts';
import { randomSecret, type LeadsSettings } from './leads/settings.ts';
import { logSmsProvider, twilioSmsProvider } from './leads/sms/provider.ts';
import { buildServer } from './server.ts';
import { createStorage } from './storage/index.ts';
import { systemResolver } from './webhooks/address.ts';
import { parseWebhookKey } from './webhooks/signing.ts';
import { parseChatKey, type ChatSettings } from './chat/settings.ts';
import { slackExchange } from './chat/slack.ts';

const config = parseConfig(ServerConfig);
const db = createDatabase(config.DATABASE_URL);

// Stripe is set up before the server (and its logger) exists; errors it reports
// go through this, pointed at the server's logger once there is one.
const billingLog = {
  error: (message: string): void => {
    process.stderr.write(`${message}\n`);
  },
};
const billing =
  config.BILLING_PROVIDER === 'stripe' && config.STRIPE_SECRET_KEY && config.STRIPE_WEBHOOK_SECRET
    ? stripeProvider({
        secretKey: config.STRIPE_SECRET_KEY,
        webhookSecret: config.STRIPE_WEBHOOK_SECRET,
        trialDays: TRIAL_DAYS,
        manageConfigurationOverride: config.STRIPE_PORTAL_CONFIGURATION_MANAGE ?? null,
        logError: (message) => {
          billingLog.error(message);
        },
      })
    : null;

// The file bucket (decision 0058), or none (files stay in Postgres). Made before
// the server's logger exists; its lines go through this until then.
const storageLog = {
  info: (obj: object, msg: string): void => {
    process.stdout.write(`${JSON.stringify({ level: 30, ...obj, msg })}\n`);
  },
  warn: (obj: object, msg: string): void => {
    process.stdout.write(`${JSON.stringify({ level: 40, ...obj, msg })}\n`);
  },
};
const storage = createStorage(s3Settings(config), storageLog);

// The server is built before the background jobs exist; email queued by a
// request is handed to them through this, once they start.
const sendQueuedEmail = { now: (): void => undefined };
// Filled in once the jobs start (below): a chat test message goes at once.
const sendChat = { now: (): void => undefined };
const sendLeadTouch = { now: (): void => undefined };
// Lead follow-up (decision 0023): off, and dry-run, unless switched on.
const leads: LeadsSettings = {
  enabled: config.LEADS_ENABLED,
  phoneCapture: config.LEADS_PHONE_CAPTURE,
  retentionDays: config.LEADS_RETENTION_DAYS,
  signingSecret: config.LEADS_SIGNING_SECRET ?? randomSecret(),
  inboundSecret: config.LEADS_INBOUND_SECRET ?? null,
  smsEnabled: config.LEADS_SMS_ENABLED,
  providerHandlesKeywords: config.SMS_PROVIDER_HANDLES_KEYWORDS,
};
// The one text: dry run unless SMS_PROVIDER=twilio with its values.
const leadsSms =
  config.SMS_PROVIDER === 'twilio' &&
  config.TWILIO_ACCOUNT_SID &&
  config.TWILIO_AUTH_TOKEN &&
  config.TWILIO_MESSAGING_SERVICE_SID
    ? twilioSmsProvider({
        accountSid: config.TWILIO_ACCOUNT_SID,
        authToken: config.TWILIO_AUTH_TOKEN,
        messagingServiceSid: config.TWILIO_MESSAGING_SERVICE_SID,
      })
    : null;
// The sign-in webhook (decision 0077): on only with its key.
const webhooks = config.WEBHOOK_SECRET_KEY
  ? { key: parseWebhookKey(config.WEBHOOK_SECRET_KEY), resolve: systemResolver }
  : null;
// Chat host alerts (decision 0113): on only with their key; Slack's one-click
// connect only with its app's id and secret as well. Never logged.
const chatAlerts: ChatSettings | null = config.CHAT_ALERTS_KEY
  ? {
      key: parseChatKey(config.CHAT_ALERTS_KEY),
      resolve: systemResolver,
      slack:
        config.SLACK_CLIENT_ID && config.SLACK_CLIENT_SECRET
          ? {
              clientId: config.SLACK_CLIENT_ID,
              exchange: slackExchange(config.SLACK_CLIENT_ID, config.SLACK_CLIENT_SECRET),
            }
          : null,
    }
  : null;
// The retention coupons (decision 0038). The cancel route reads this object on
// each request, so the start-up check below fills it in place.
const retentionCoupons: RetentionCoupons = { ...NO_COUPONS };
// "Start from your current form" (decision 0083): on wherever ANTHROPIC_API_KEY is set.
const paperForms = paperFormSettings(config);
const paperFormReader =
  paperForms?.provider === 'anthropic'
    ? anthropicReader({ apiKey: paperForms.apiKey, model: paperForms.model })
    : paperForms?.provider === 'fake'
      ? fakeReader()
      : null;
// AI reading (decision 0108): on wherever ANTHROPIC_API_KEY is set, unless
// AI_FEATURES=false. The log is filled in once the server exists (below).
const aiLog: AiLog = { info: () => undefined, warn: () => undefined };
const ai = aiSettings(config);
const aiService: AiService | null = ai
  ? createAiService({
      reader:
        ai.provider === 'anthropic'
          ? anthropicAiReader({ apiKey: ai.apiKey, model: ai.model })
          : fakeAiReader(undefined, ai.model),
      caps: ai.caps,
      timeoutMs: ai.timeoutMs,
      log: aiLog,
    })
  : null;
const app = await buildServer({
  db,
  logLevel: config.LOG_LEVEL,
  trustProxy: config.TRUST_PROXY,
  publicUrl: config.PUBLIC_URL,
  allowDraftPacks: config.ALLOW_DRAFT_PACKS,
  signupMaxPerHour: config.SIGNUP_MAX_PER_HOUR,
  documentsMaxPerDay: config.DOCUMENTS_MAX_PER_DAY,
  schedulingEnabled: config.SCHEDULING_ENABLED,
  // Required in production (config); elsewhere the development value.
  ...(config.BOOKING_LINK_SECRET ? { bookingLinkSecret: config.BOOKING_LINK_SECRET } : {}),
  demoEnabled: config.DEMO_ENABLED,
  reviewAsk: reviewAskSettings(config),
  paperFormReader,
  ai: aiService,
  webhooks,
  chatAlerts,
  onChatQueued: () => {
    sendChat.now();
  },
  storage,
  billing,
  // Filled in once Stripe confirms each coupon (below); none offered until then.
  retentionCoupons,
  leads,
  ...(leadsSms ? { leadsSms } : {}),
  onLeadQueued: () => {
    sendLeadTouch.now();
  },
  onEmailQueued: () => {
    sendQueuedEmail.now();
  },
});
billingLog.error = (message) => {
  app.log.error(message);
};
storageLog.info = (obj, msg) => {
  app.log.info(obj, msg);
};
storageLog.warn = (obj, msg) => {
  app.log.warn(obj, msg);
};
app.log.info({ storage: storage.driver, uploads: storage.mode }, 'file storage');
app.log.info({ paperFormDrafts: paperFormReader?.provider ?? 'off' }, 'paper form drafts');
aiLog.info = (obj, msg) => {
  app.log.info(obj, msg);
};
aiLog.warn = (obj, msg) => {
  app.log.warn(obj, msg);
};
// The model, never the key.
app.log.info(
  { aiReading: aiService ? { provider: aiService.provider, model: aiService.model } : 'off' },
  'ai reading',
);
// Whether new checkouts can start (decision 0067): both prices found by lookup
// key and equal to PRICES. A problem is logged at error level by the resolver;
// the app starts either way, and checkout answers 502 until it is fixed.
// Each retention coupon is offered only once Stripe confirms it exists exactly
// as described; a missing or different one logs an error and stays hidden.
if (billing)
  void checkRetentionCoupons(
    (id) => billing.couponFacts(id),
    (message) => {
      app.log.error(message);
    },
  ).then((checked) => {
    Object.assign(retentionCoupons, checked);
  });
if (billing)
  void billing.checkPrices().then((ok) => {
    if (ok) app.log.info('Stripe prices: both found and equal to PRICES');
    else app.log.error('Stripe prices: not both usable at startup; new checkouts are refused');
  });

// The config check has already refused to start without each transport's settings.
const transport =
  config.EMAIL_TRANSPORT === 'postmark' && config.POSTMARK_SERVER_TOKEN && config.EMAIL_FROM
    ? withBrandedHtml(
        postmarkTransport({ serverToken: config.POSTMARK_SERVER_TOKEN, from: config.EMAIL_FROM }),
        config.PUBLIC_URL,
      )
    : config.EMAIL_TRANSPORT === 'resend' && config.RESEND_API_KEY && config.EMAIL_FROM
      ? withBrandedHtml(
          resendTransport({ apiKey: config.RESEND_API_KEY, from: config.EMAIL_FROM }),
          config.PUBLIC_URL,
        )
      : config.EMAIL_TRANSPORT === 'file' && config.EMAIL_OUTBOX_FILE
        ? fileTransport(config.EMAIL_OUTBOX_FILE)
        : logTransport(app.log);
// Follow-up email has its own path (decision 0023). Dry run unless
// LEADS_EMAIL_MODE=live, which the config check allows only with a provider,
// its key and a signing secret.
const leadIdentity = {
  from: config.LEADS_FROM_EMAIL,
  replyTo: addressOf(config.LEADS_REPLY_TO ?? config.EMAIL_FROM ?? config.LEADS_FROM_EMAIL),
};
const leadEmail =
  config.LEADS_EMAIL_MODE === 'live' &&
  config.LEADS_EMAIL_PROVIDER === 'resend' &&
  config.RESEND_API_KEY
    ? resendLeadTransport({ ...leadIdentity, apiKey: config.RESEND_API_KEY })
    : config.LEADS_EMAIL_MODE === 'live' &&
        config.LEADS_EMAIL_PROVIDER === 'postmark' &&
        config.POSTMARK_SERVER_TOKEN
      ? postmarkLeadTransport({
          ...leadIdentity,
          serverToken: config.POSTMARK_SERVER_TOKEN,
          stream: config.LEADS_EMAIL_STREAM,
        })
      : logLeadTransport(app.log);
// With billing on, a site that never started a trial is deleted after 90 days (decision 0021).
const jobs: Jobs = startJobs(db, transport, app.log, {
  billingEnabled: config.BILLING_PROVIDER === 'stripe',
  publicUrl: config.PUBLIC_URL,
  storage,
  sweepDryRun: config.STORAGE_SWEEP_DRY_RUN,
  webhooks,
  chatAlerts,
  billing,
  leads: {
    settings: leads,
    sender: leadSender({
      email: leadEmail,
      sms: leadsSms ?? logSmsProvider(app.log),
      publicUrl: config.PUBLIC_URL,
      signingSecret: leads.signingSecret,
    }),
  },
});
sendLeadTouch.now = jobs.kickLeads;
sendQueuedEmail.now = jobs.kickEmail;
sendChat.now = jobs.kickChat;

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  jobs.stop();
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
