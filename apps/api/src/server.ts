import { randomBytes } from 'node:crypto';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyError, type FastifyInstance, type FastifyRequest } from 'fastify';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type { AiService } from './ai/service.ts';
import type { Database } from './db/database.ts';
import {
  applyRouteAccess,
  locationRuleFor,
  type Authenticators,
  type LocationRule,
  type RouteAccess,
} from './http/access.ts';
import { entryAuthenticator } from './http/entry-auth.ts';
import { redirectWww } from './http/canonical-host.ts';
import { registerErrorHandling } from './http/errors.ts';
import { requireSameOrigin } from './http/same-origin.ts';
import { securityHeaders } from './http/security-headers.ts';
import { userAuthenticator } from './http/user-auth.ts';
import { loadPacks, offeredAtSignUp } from './packs/catalog.ts';
import { packRoutes } from './routes/packs.ts';
import { authRoutes } from './routes/auth.ts';
import type { BillingProvider } from './billing/provider.ts';
import { billingRoutes, billingWebhookRoute } from './routes/billing.ts';
import { referralRoutes } from './routes/referrals.ts';
import { locationRoutes } from './routes/locations.ts';
import { NO_COUPONS, type RetentionCoupons } from './billing/retention.ts';
import { brandingRoutes } from './routes/branding.ts';
import { paperSheetScanRoutes } from './routes/paper-sheet-scan.ts';
import { paperSheetRoutes } from './routes/paper-sheets.ts';
import { previousRecordRoutes } from './routes/previous-records.ts';
import { exportRoutes } from './routes/exports.ts';
import { auditorRoutes } from './routes/auditor.ts';
import { samplePacketRoutes } from './routes/sample-packet.ts';
import { procedureRoutes } from './routes/procedure.ts';
import { siteRoutes } from './routes/site.ts';
import { siteLinkRoutes } from './leads/site-link.ts';
import { toolsRoutes } from './routes/tools.ts';
import { teamRoutes } from './routes/team.ts';
import { setupHelpRoutes } from './routes/setup-help.ts';
import { featureRequestRoutes } from './routes/feature-request.ts';
import { contentRoutes } from './routes/content.ts';
import { entryRoutes } from './routes/entry.ts';
import { checkInCounter, type CheckInCounter } from './domain/check-in-counts.ts';
import { recordRoutes } from './routes/record.ts';
import { clientAddress } from './http/client-address.ts';
import { ensureDemoSite } from './domain/demo.ts';
import { reviewAskRoutes } from './routes/review-ask.ts';
import { sharePromptRoutes } from './routes/share-prompt.ts';
import { testimonialAskRoutes } from './routes/testimonial-ask.ts';
import { webhookRoutes } from './routes/webhooks.ts';
import type { WebhookSettings } from './webhooks/sender.ts';
import type { ChatSettings } from './chat/settings.ts';
import { chatAlertRoutes } from './routes/chat-alerts.ts';
import { schedulingRoutes } from './routes/scheduling.ts';
import { certificateLinkRoutes } from './routes/certificate-links.ts';
import { inviteRoutes } from './routes/invites.ts';
import { safetyVideoRoutes } from './routes/safety-video.ts';
import { staffRoutes } from './routes/staff.ts';
import { staffEmailRoutes } from './routes/staff-emails.ts';
import { previewRoutes } from './routes/preview.ts';
import { healthRoutes } from './routes/health.ts';
import { DEFAULT_WEB_ROOT, webRoutes } from './routes/web.ts';
import { leadsRoutes, redactPathSecrets } from './leads/routes.ts';
import {
  requestSerializer,
  SecretPaths,
  type SerializedError,
  serializeError,
} from './http/log-redaction.ts';
import { LEADS_OFF, type LeadsSettings } from './leads/settings.ts';
import { logSmsProvider, type SmsProvider } from './leads/sms/provider.ts';
import { postgresStorage } from './storage/postgres.ts';
import type { ReviewAskSettings } from './domain/review-ask.ts';
import type { Storage } from './storage/index.ts';
import type { PaperFormReader } from './paper-forms/reader.ts';
import { paperFormRoutes } from './routes/paper-forms.ts';
import { certificateReadingRoutes } from './routes/certificate-reading.ts';

/** Every route the server answers, with its declared access. Read by the route invariants. */
export interface RouteRecord {
  method: string;
  url: string;
  access: RouteAccess;
  rateLimited: boolean;
  roles: readonly string[] | null;
  /** For 'user' routes: what a person with some of the locations may do (decision 0106). */
  locations: LocationRule | null;
  signedWebhook: boolean;
  websiteForm: boolean;
}

declare module 'fastify' {
  interface FastifyInstance {
    routeTable: readonly RouteRecord[];
    /** Our own check-in record's counts (decision 0075). */
    checkIns: CheckInCounter;
  }
}

export interface ServerDeps {
  db: Database;
  /** Replaces the default authenticators, e.g. to test an access level in isolation. */
  authenticators?: Authenticators;
  logLevel?: string;
  /** Where log lines go instead of stdout (tests that read the log). */
  logStream?: NodeJS.WritableStream;
  /** Behind the host's proxy, the client IP comes from X-Forwarded-For. */
  trustProxy?: boolean;
  /** The built web app to serve. Defaults to apps/web/dist. */
  webRoot?: string;
  /** The address people use. Links in emails point here; change requests must come from it. */
  publicUrl?: string;
  /** Offer every industry pack at sign-up, drafts included (development, staging). */
  allowDraftPacks?: boolean;
  /** Where the industry packs are read from. Defaults to packs/ (tests point elsewhere). */
  packsDir?: string;
  /** Called after a request has queued email, so it can be sent straight away. */
  onEmailQueued?: () => void;
  /** Stripe, where billing is switched on. Null or absent: billing off, QR codes always live. */
  billing?: BillingProvider | null;
  /** Coupons Stripe's cancel page may offer (decision 0038). Absent: none. */
  retentionCoupons?: RetentionCoupons;
  /** Lead follow-up (decision 0023). Absent: off. */
  leads?: LeadsSettings;
  /** Called after a sign-up has scheduled a lead's first email, so it goes at once. */
  onLeadQueued?: () => void;
  /** The SMS provider, for inbound texts. Absent: the dry-run one, which accepts none. */
  leadsSms?: SmsProvider;
  /** New customers an hour, all together (SIGNUP_MAX_PER_HOUR). Absent: no cap. */
  signupMaxPerHour?: number;
  /** Documents a customer's visitors may upload a day (DOCUMENTS_MAX_PER_DAY). Absent: no cap. */
  documentsMaxPerDay?: number;
  /** Appointment scheduling (decision 0047). Absent: off, every booking route a 404. */
  schedulingEnabled?: boolean;
  /**
   * BOOKING_LINK_SECRET (decision 0126): what a booking's links are worked out
   * under. Absent: DEVELOPMENT_BOOKING_LINK_SECRET (development and tests;
   * the configuration refuses production without the variable).
   */
  bookingLinkSecret?: string;
  /** The live demo (decision 0049). Absent: off, /try and the demo token a 404. */
  demoEnabled?: boolean;
  /** The private file bucket (decision 0058). Absent: none, files stay in Postgres. */
  storage?: Storage;
  /** The owner's G2 review banner (decision 0064). Absent or null: off, nothing renders. */
  reviewAsk?: ReviewAskSettings | null;
  /**
   * "Start from your current form" (on with ANTHROPIC_API_KEY, decision 0083): the
   * reader that drafts a setup. Absent or null: off, every route a 404.
   */
  paperFormReader?: PaperFormReader | null;
  /**
   * AI reading for the site (decision 0108): certificates of insurance and old
   * paper sign-in sheets. On with ANTHROPIC_API_KEY unless AI_FEATURES=false.
   * Absent or null: off, every AI route a 404, every AI button hidden.
   */
  ai?: AiService | null;
  /** Tests only: told of each paper-form reading started, to wait for it. */
  onPaperFormReading?: (reading: Promise<void>) => void;
  /** The clock the review banner's rules, a helper's end, the 60-day refund window and a pass link's end (decision 0130) read (tests move it). Absent: the real one. */
  now?: () => Date;
  /** The sign-in webhook (decision 0077). Absent or null: off, its routes a 404. */
  webhooks?: WebhookSettings | null;
  /** Chat host alerts (decision 0113). Absent or null: off, nothing in Setup, its routes a 404. */
  chatAlerts?: ChatSettings | null;
  /** Called after a request has queued a chat test message, so it is sent straight away. */
  onChatQueued?: () => void;
  /** How often the check-in counts are written (decision 0075). Absent: once a minute. */
  checkInFlushEveryMs?: number;
}

/** The logger's serializers: requests with their secrets masked, errors without row values. */
export const loggerSerializers = (secretPaths: SecretPaths) => {
  const req = requestSerializer(secretPaths, redactPathSecrets);
  return {
    req: (request: FastifyRequest) => req(request),
    err: (err: FastifyError) => serializeError(err) as SerializedError,
  };
};

export const DEFAULT_PUBLIC_URL = 'http://localhost:5173';
/** Development and tests only: production refuses to start without BOOKING_LINK_SECRET. */
export const DEVELOPMENT_BOOKING_LINK_SECRET = 'development-only-booking-link-secret-0126';

export async function buildServer(deps: ServerDeps): Promise<FastifyInstance> {
  const publicUrl = deps.publicUrl ?? DEFAULT_PUBLIC_URL;
  const authenticators: Authenticators = deps.authenticators ?? {
    entry: entryAuthenticator(deps.db, Boolean(deps.billing), deps.demoEnabled === true),
    user: userAuthenticator(deps.db, deps.now),
  };
  const storage = deps.storage ?? postgresStorage();
  const allPacks = loadPacks(deps.packsDir);
  const offeredPacks = offeredAtSignUp(allPacks, deps.allowDraftPacks === true);
  // The demo site exists before the first request reaches it (decision 0049).
  if (deps.demoEnabled) await ensureDemoSite(deps.db, allPacks);
  const secretPaths = new SecretPaths();
  const app = Fastify({
    trustProxy: deps.trustProxy ?? false,
    // Unique across restarts and instances, unlike Fastify's counter, so an
    // error id a staff member sends with Help finds one request (decision 0085).
    genReqId: () => randomBytes(6).toString('base64url'),
    logger: {
      level: deps.logLevel ?? 'info',
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      redact: ['req.headers.authorization', 'req.headers.cookie'],
      // A secret carried in a path never reaches a log (decision 0123): the
      // lead reply webhook's, and every route parameter named as a token or
      // secret, read from the routes as they are registered. A database
      // error's detail and values never do either.
      serializers: loggerSerializers(secretPaths),
    },
  }).withTypeProvider<ZodTypeProvider>();

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);
  const routeTable: RouteRecord[] = [];
  app.decorate('routeTable', routeTable);
  app.addHook('onRoute', (route) => {
    secretPaths.add(route.url);
    const access = applyRouteAccess(route, authenticators);
    for (const method of [route.method].flat()) {
      routeTable.push({
        method,
        url: route.url,
        access,
        rateLimited: route.config?.rateLimit !== undefined,
        roles: route.config?.roles ?? null,
        locations: access === 'user' ? locationRuleFor(route.config?.locations, method) : null,
        signedWebhook: route.config?.signedWebhook === true,
        websiteForm: route.config?.websiteForm === true,
      });
    }
  });
  registerErrorHandling(app);
  // Our own check-in record (decision 0075): each answer adds to a sum in
  // memory as it goes out (no I/O), and the sums are written about once a minute.
  const checkIns = checkInCounter(deps.db, app.log, {
    ...(deps.now ? { now: deps.now } : {}),
    ...(deps.checkInFlushEveryMs ? { flushEveryMs: deps.checkInFlushEveryMs } : {}),
  });
  app.decorate('checkIns', checkIns);
  app.addHook('onSend', async (request, reply, payload) => {
    checkIns.count(request, reply);
    return payload;
  });
  app.addHook('onClose', async () => checkIns.close());
  // The browser sends files to the bucket: its origin, and only it, joins connect-src.
  securityHeaders(app, publicUrl, storage.browserOrigins);
  redirectWww(app);
  requireSameOrigin(app, publicUrl);
  await app.register(cookie);
  // Limits are opt-in per route (config.rateLimit); in-memory, per instance.
  // Running more than one instance needs a shared store (see docs/architecture.md).
  await app.register(rateLimit, {
    global: false,
    // Behind Railway, X-Real-IP is the caller's address: Railway's edge sets
    // it and overwrites any copy the caller sends (Railway docs, Networking >
    // Public Networking, specs and limits: the headers the edge adds). Unlike
    // X-Forwarded-For, which the caller can start themselves, so it never keys
    // a limit. Without a trusted proxy, or without the header, the socket's.
    keyGenerator: (request) => clientAddress(request, deps.trustProxy === true),
  });

  await app.register(healthRoutes(deps.db, storage));
  const schedulingEnabled = deps.schedulingEnabled === true;
  await app.register(
    entryRoutes(deps.db, deps.onEmailQueued, {
      documentsMaxPerDay: deps.documentsMaxPerDay ?? null,
      schedulingEnabled,
      trustProxy: deps.trustProxy === true,
      storage,
      aiReading: Boolean(deps.ai),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  await app.register(
    authRoutes(
      {
        db: deps.db,
        publicUrl,
        emailQueued: deps.onEmailQueued ?? (() => undefined),
        schedulingEnabled,
        uploads: storage.mode,
        paperFormDrafts: Boolean(deps.paperFormReader),
        aiReading: Boolean(deps.ai),
        webhooks: Boolean(deps.webhooks),
        chatAlerts: Boolean(deps.chatAlerts),
      },
      offeredPacks,
      { settings: deps.leads ?? LEADS_OFF, onQueued: deps.onLeadQueued ?? (() => undefined) },
      deps.signupMaxPerHour ?? null,
    ),
  );
  await app.register(
    leadsRoutes(
      deps.db,
      deps.leads ?? LEADS_OFF,
      publicUrl,
      deps.leadsSms ?? logSmsProvider(app.log),
    ),
  );
  await app.register(staffRoutes(deps.db, publicUrl, storage));
  await app.register(staffEmailRoutes(deps.db));
  await app.register(previewRoutes(deps.db));
  await app.register(packRoutes(deps.db, allPacks, offeredPacks));
  await app.register(contentRoutes(deps.db));
  await app.register(brandingRoutes(deps.db));
  await app.register(exportRoutes(deps.db));
  await app.register(auditorRoutes(deps.db, publicUrl));
  await app.register(webhookRoutes(deps.db, deps.webhooks ?? null));
  await app.register(
    chatAlertRoutes(
      deps.db,
      deps.chatAlerts ?? null,
      publicUrl,
      deps.onChatQueued ?? (() => undefined),
    ),
  );
  await app.register(previousRecordRoutes(deps.db));
  await app.register(paperSheetRoutes({ db: deps.db, storage }));
  await app.register(paperSheetScanRoutes({ db: deps.db, storage, ai: deps.ai ?? null }));
  await app.register(procedureRoutes(deps.db));
  await app.register(
    teamRoutes({
      db: deps.db,
      publicUrl,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
      now: deps.now ?? (() => new Date()),
    }),
  );
  await app.register(
    setupHelpRoutes({
      db: deps.db,
      publicUrl,
      storage,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
    }),
  );
  await app.register(
    featureRequestRoutes({
      db: deps.db,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
    }),
  );
  await app.register(
    paperFormRoutes({
      db: deps.db,
      storage,
      reader: deps.paperFormReader ?? null,
      ...(deps.onPaperFormReading ? { onReading: deps.onPaperFormReading } : {}),
    }),
  );
  await app.register(
    billingRoutes(deps.db, deps.billing ?? null, publicUrl, {
      coupons: deps.retentionCoupons ?? NO_COUPONS,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  await app.register(
    billingWebhookRoute(deps.db, deps.billing ?? null, {
      publicUrl,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
    }),
  );
  await app.register(referralRoutes(deps.db, publicUrl));
  await app.register(
    locationRoutes(deps.db, deps.billing ?? null, publicUrl, {
      emailQueued: deps.onEmailQueued ?? (() => undefined),
    }),
  );
  await app.register(
    reviewAskRoutes({
      db: deps.db,
      settings: deps.reviewAsk ?? null,
      billingEnabled: Boolean(deps.billing),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  await app.register(
    testimonialAskRoutes({
      db: deps.db,
      g2: deps.reviewAsk ?? null,
      billingEnabled: Boolean(deps.billing),
      emailQueued: deps.onEmailQueued ?? (() => undefined),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  await app.register(
    sharePromptRoutes({
      db: deps.db,
      publicUrl,
      reviewAsk: deps.reviewAsk ?? null,
      billingEnabled: Boolean(deps.billing),
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  await app.register(
    schedulingRoutes({
      db: deps.db,
      publicUrl,
      enabled: schedulingEnabled,
      billingEnabled: Boolean(deps.billing),
      documentsMaxPerDay: deps.documentsMaxPerDay ?? null,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
      storage,
      linkSecret: deps.bookingLinkSecret ?? DEVELOPMENT_BOOKING_LINK_SECRET,
      now: deps.now ?? (() => new Date()),
    }),
  );
  // Pre-registration invites (decision 0088).
  await app.register(
    inviteRoutes({
      db: deps.db,
      publicUrl,
      billingEnabled: Boolean(deps.billing),
      documentsMaxPerDay: deps.documentsMaxPerDay ?? null,
      emailQueued: deps.onEmailQueued ?? (() => undefined),
      storage,
    }),
  );
  // Contractor certificate emails (decision 0099): the upload link, the opt-out, the setting.
  await app.register(
    certificateLinkRoutes({
      db: deps.db,
      publicUrl,
      billingEnabled: Boolean(deps.billing),
      documentsMaxPerDay: deps.documentsMaxPerDay ?? null,
      aiReading: Boolean(deps.ai),
    }),
  );
  // Reading a contractor's certificate of insurance (decision 0109).
  await app.register(
    certificateReadingRoutes({
      db: deps.db,
      ai: deps.ai ?? null,
      billingEnabled: Boolean(deps.billing),
    }),
  );
  // The site's safety video (decision 0089).
  await app.register(
    safetyVideoRoutes({ db: deps.db, storage, billingEnabled: Boolean(deps.billing) }),
  );
  await app.register(
    siteRoutes(publicUrl, { demoEnabled: deps.demoEnabled === true, schedulingEnabled }),
  );
  // "Visitor sign-in by Entrisa": a count per place and day, then /for-your-site (decision 0097).
  await app.register(siteLinkRoutes(deps.db, deps.now));
  await app.register(
    toolsRoutes(publicUrl, { demoEnabled: deps.demoEnabled === true, schedulingEnabled }),
  );
  await app.register(
    recordRoutes(deps.db, publicUrl, {
      demoEnabled: deps.demoEnabled === true,
      schedulingEnabled,
      ...(deps.now ? { now: deps.now } : {}),
    }),
  );
  // The public sample audit packet (decision 0070), whether or not the demo is on.
  await app.register(samplePacketRoutes(allPacks));
  await webRoutes(app, deps.webRoot ?? DEFAULT_WEB_ROOT, publicUrl, {
    schedulingEnabled,
    demoEnabled: deps.demoEnabled === true,
  });

  await app.ready();
  // A server that offers nothing at sign-up cannot take a customer: say so loudly.
  if (offeredPacks.size === 0) app.log.error('no packs offered at sign-up');
  return app;
}
