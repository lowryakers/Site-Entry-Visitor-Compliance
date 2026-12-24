// INVARIANT: no route is reachable unless it says who may call it, and the
// public surface is an explicit, reviewed list.
import type { RouteOptions } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import type { Database } from '../../src/db/database.ts';
import { applyRouteAccess, RouteDeclarationError } from '../../src/http/access.ts';
import { buildServer } from '../../src/server.ts';
import { runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';

// Everything reachable without signing in: 'public' routes, and 'entry' routes,
// which anyone holding a poster's QR code can call. Adding to either list widens
// what strangers can reach. It changes in review, on purpose.
const UNAUTHENTICATED_ROUTES = {
  // GET /* serves the built web app's files (a file route; see routes/web.ts).
  public: [
    'GET /',
    'GET /*',
    'GET /api/health',
    'GET /dpa',
    'GET /health',
    'GET /privacy',
    'GET /terms',
    // Help and the guides (decision 0039).
    'GET /support',
    'GET /quickstart',
    // The live demo's way in (decision 0049); only registered while DEMO_ENABLED.
    'GET /try',
    'GET /security',
    'GET /plain-terms',
    // Our own check-in record (decision 0075): totals across every site, rate-limited.
    'GET /record',
    // The comparison pages (decision 0052), rate-limited.
    'GET /envoy-alternative',
    'GET /swipedon-alternative',
    'GET /greetly-alternative',
    'GET /ilobby-alternative',
    // The cost guide (decision 0063), English and Spanish, rate-limited.
    'GET /visitor-management-software-cost',
    'GET /es/visitor-management-software-cost',
    // The feature comparison (decision 0066), English and Spanish, and its data
    // to download; all rate-limited.
    'GET /compare',
    'GET /es/compare',
    'GET /compare.json',
    'GET /compare.md',
    // The sample audit packet (decision 0070), English and Spanish: made-up
    // records, no database read, rate-limited, noindex.
    'GET /sample-audit-packet.pdf',
    'GET /es/sample-audit-packet.pdf',
    // A link a site shares with its auditor (decision 0082): the token in the
    // path resolves through app.resolve_auditor_link; read-only, rate-limited.
    'GET /api/auditor/:token',
    'GET /api/auditor/:token/visits',
    'GET /api/auditor/:token/check',
    'GET /api/auditor/:token/packet.pdf',
    // The solution pages (decision 0051); /dock-scheduling is 404 unless SCHEDULING_ENABLED.
    'GET /food-plant-visitor-sign-in',
    'GET /visitor-management-for-manufacturing',
    'GET /contractor-sign-in',
    'GET /warehouse-driver-check-in',
    'GET /digital-visitor-log',
    'GET /dock-scheduling',
    // Buyer questions on the solution template (decision 0107).
    'GET /contractor-coi-tracking',
    'GET /emergency-roll-call',
    // Company facts (decision 0107).
    'GET /about',
    // The front page's pricing section, as an address (decision 0107): a 301, no body.
    'GET /pricing',
    'GET /pricing/',
    // The free tools (decision 0053): three pages of files, and the QR poster
    // maker's form and its POST (rate-limited, nothing stored).
    'GET /visitor-sign-in-sheet',
    'GET /visitor-policy-template',
    'GET /visitor-health-questionnaire',
    'GET /qr-sign-in-poster',
    'POST /qr-sign-in-poster',
    // Renamed tool files: a 301 from the old name to the new one, no body.
    'GET /tools/entrisa-visitor-health-questionnaire-v1.pdf',
    'GET /tools/entrisa-visitor-health-questionnaire-v1.png',
    // For search engines: what may be read, and the list of public pages.
    'GET /robots.txt',
    'GET /sitemap.xml',
    // A plain-text summary of the site for language-model tools (decision 0043).
    'GET /llms.txt',
    // The setup guide for AI assistants, as a page and as Markdown.
    'GET /agents',
    'GET /agents.md',
    // Where "Visitor sign-in by Entrisa" leads (decision 0097): a page kept out
    // of search, and the app's redirect to it that counts per place and day
    // (no visitor data), both rate-limited.
    'GET /for-your-site',
    'GET /r/site-link/:place',
    'GET /api/packs',
    // A pack's visitor screens from sign-up's "See what visitors will see"
    // (decision 0078): built from the pack file, no database, rate-limited.
    'GET /api/packs/:packId/preview',
    'POST /api/packs/:packId/preview/visits',
    // Its stop at the questions (decision 0091): the same, no database, rate-limited.
    'POST /api/packs/:packId/preview/screening',
    // Lead follow-up (decision 0023): whether sign-up offers the optional phone field.
    'GET /api/leads/config',
    // The unsubscribe link in every follow-up email, and its one-click POST.
    'GET /leads/unsubscribe/:token',
    'POST /leads/unsubscribe/:token',
    // A reply to a follow-up, forwarded by the mail host; 404 unless switched on.
    'POST /api/leads/email/inbound/:secret',
    // Texts back from leads, from the SMS provider; refused (403) unless signed.
    'POST /api/leads/sms/inbound',
    'POST /api/auth/consume',
    'POST /api/auth/login',
    'POST /api/billing/webhook',
    'POST /api/signup',
    // Whether a ?ref= code is a site's (decision 0098): yes or no, nothing else; rate-limited.
    'GET /api/referrals/check',
    // Appointment scheduling (decision 0047): 404 unless SCHEDULING_ENABLED and the site has it on.
    // The site's booking page, its logo, its open times, and making a booking.
    'GET /api/book/:pageToken',
    'GET /api/book/:pageToken/logo',
    'GET /api/book/:pageToken/slots',
    'POST /api/book/:pageToken/bookings',
    // The booker's link: see the booking, move it, cancel it.
    'GET /api/bookings/manage/:token',
    // Open times to move it to: its own kind, its own slot not counted.
    'GET /api/bookings/manage/:token/slots',
    'POST /api/bookings/manage/:token/reschedule',
    'POST /api/bookings/manage/:token/cancel',
    // The forwardable link: driver details and the bill of lading; no booker power.
    'GET /api/bookings/details/:token',
    'PUT /api/bookings/details/:token',
    'POST /api/bookings/details/:token/bol',
    // A bill of lading sent straight to the file bucket (decision 0058): a
    // signed PUT for it, and a new one for the same file after a failed send.
    'POST /api/bookings/details/:token/bol/uploads',
    'POST /api/bookings/details/:token/bol/uploads/retry',
    // The file bucket's state for the uptime monitor: counts only (decision 0058).
    'GET /api/health/storage',
    // A visitor's invite link (decision 0088): the page and its logo, the
    // details and signatures, and a certificate sent straight to the bucket.
    // 410 once canceled, used, or past the day after its date.
    'GET /api/invites/:token',
    'GET /api/invites/:token/logo',
    'POST /api/invites/:token',
    'POST /api/invites/:token/uploads',
    'POST /api/invites/:token/uploads/retry',
    // The site's safety video before arriving (decision 0089): only for an open invite.
    'GET /api/invites/:token/safety-video',
    'GET /api/invites/:token/safety-video/captions/:language',
    'GET /api/invites/:token/safety-video/file',
    'POST /api/invites/:token/safety-video/watched',
    // The safety video on the visitor's own phone, from the gate's code (decision 0089).
    'GET /api/video-tickets/:token',
    'GET /api/video-tickets/:token/safety-video',
    'GET /api/video-tickets/:token/safety-video/captions/:language',
    'GET /api/video-tickets/:token/safety-video/file',
    'POST /api/video-tickets/:token/watched',
    // A contractor's certificate link from the expiry email (decision 0099):
    // the page (first name and site name only) and one upload, until 30 days
    // after the old certificate's last day. Never signs anyone in.
    'GET /api/certificate-links/:token',
    'POST /api/certificate-links/:token',
    // Reading the certificate chosen there, and the person's check of it (decision 0109).
    'POST /api/certificate-links/:token/readings',
    'POST /api/certificate-links/:token/readings/:readingId',
    // The same email's opt-out: a page with one button, and its post.
    'GET /certificates/stop/:token',
    'POST /certificates/stop/:token',
  ],
  entry: [
    'GET /api/entry/:entryToken',
    'GET /api/entry/:entryToken/logo',
    'GET /api/entry/:entryToken/documents/:documentToken',
    'GET /api/entry/:entryToken/passes/:passToken',
    // The site's safety video at the gate (decision 0089).
    'GET /api/entry/:entryToken/safety-video',
    'GET /api/entry/:entryToken/safety-video/captions/:language',
    'GET /api/entry/:entryToken/safety-video/file',
    'POST /api/entry/:entryToken/safety-video/tickets',
    'POST /api/entry/:entryToken/safety-video/tickets/status',
    'POST /api/entry/:entryToken/passes/:passToken/sign-out',
    // A pending document's retry from the visitor's own pass (decision 0058).
    'POST /api/entry/:entryToken/passes/:passToken/uploads/retry',
    'POST /api/entry/:entryToken/visits',
    // A details link's booking, to pre-fill the check-in at this site today (decision 0047).
    'GET /api/entry/:entryToken/bookings/:bookingToken',
    // A returning phone asking what it need not sign again (decision 0035).
    'POST /api/entry/:entryToken/returning',
    // The screening answers as the visitor continues from them (decision 0091).
    'POST /api/entry/:entryToken/screening',
    // A document's file, sent straight to the file bucket (decision 0058): a
    // signed PUT for it, and a new one for the same file after a failed send.
    'POST /api/entry/:entryToken/uploads',
    'POST /api/entry/:entryToken/uploads/retry',
    // A phone holding an invite asking whether it is for this site (decision 0088).
    // Reading a certificate as it is chosen, and the visitor's check of it (decision 0109).
    'POST /api/entry/:entryToken/certificate-readings',
    'POST /api/entry/:entryToken/certificate-readings/:readingId',
    'POST /api/entry/:entryToken/invite',
    // Sign-ins a kiosk or a visitor's own phone kept with no signal (decisions 0090, 0094).
    'POST /api/entry/:entryToken/offline-visits',
    // A sign-out a phone kept with no signal, sent to its pass (decision 0094).
    'POST /api/entry/:entryToken/passes/:passToken/offline-sign-out',
  ],
};

let db: Database;
beforeAll(() => {
  db = runtimeDatabase();
});
afterAll(async () => {
  await db.destroy();
});

describe('the server', () => {
  it('exposes exactly the reviewed unauthenticated routes', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const routesWith = (access: string) =>
      app.routeTable
        .filter((r) => r.access === access && r.method !== 'HEAD')
        .map((r) => `${r.method} ${r.url}`)
        .sort();
    expect({ public: routesWith('public'), entry: routesWith('entry') }).toEqual({
      public: [...UNAUTHENTICATED_ROUTES.public].sort(),
      entry: [...UNAUTHENTICATED_ROUTES.entry].sort(),
    });
    await app.close();
  });

  it('rate-limits every unauthenticated route that touches customer data or sends email', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const unlimited = app.routeTable
      .filter(
        (r) =>
          r.method !== 'HEAD' &&
          !r.rateLimited &&
          (r.access === 'entry' || (r.access === 'public' && r.method !== 'GET')),
      )
      .map((r) => `${r.method} ${r.url}`);
    expect(unlimited).toEqual([]);
    await app.close();
  });

  // A concrete URL for a route pattern: parameters get well-formed dummy values.
  const concrete = (url: string) =>
    url.replace(/:(\w+)/g, (_m, name: string) =>
      /Id$/.test(name) ? '00000000-0000-4000-8000-000000000000' : 'AAAAAAAAAAAAAAAAAAAAAAAA',
    );

  // The only routes that may skip the same-origin rule: webhooks that prove
  // themselves by signature. Adding one changes in review, on purpose.
  const SIGNED_WEBHOOKS = [
    'POST /api/billing/webhook',
    // One-click unsubscribe (RFC 8058) posts from mail providers; the token is signed.
    'POST /leads/unsubscribe/:token',
    // The same for contractor certificate emails (decision 0099); the random token is the proof.
    'POST /certificates/stop/:token',
    // Lead replies, forwarded by the mail host; the secret in the path is the proof.
    'POST /api/leads/email/inbound/:secret',
    // Texts back from leads; the SMS provider's signature is the proof.
    'POST /api/leads/sms/inbound',
  ];

  it('exempts only reviewed, public, signed webhooks from the same-origin rule', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const exempt = app.routeTable.filter((r) => r.signedWebhook);
    expect(exempt.map((r) => `${r.method} ${r.url}`).sort()).toEqual([...SIGNED_WEBHOOKS].sort());
    expect(exempt.every((r) => r.access === 'public' && r.rateLimited)).toBe(true);
    await app.close();
  });

  // Forms on the public website that may also post from its own origin,
  // entrisa.com (decision 0053). Adding one changes in review, on purpose.
  const WEBSITE_FORMS = ['POST /qr-sign-in-poster'];

  it('lets only reviewed, public, rate-limited website forms post from the website', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const forms = app.routeTable.filter((r) => r.websiteForm);
    expect(forms.map((r) => `${r.method} ${r.url}`).sort()).toEqual([...WEBSITE_FORMS].sort());
    expect(forms.every((r) => r.access === 'public' && r.rateLimited && !r.signedWebhook)).toBe(
      true,
    );
    await app.close();
  });

  it('refuses every change request that does not come from our own site', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const changing = app.routeTable.filter(
      (r) => !['GET', 'HEAD', 'OPTIONS'].includes(r.method) && !r.signedWebhook,
    );
    expect(changing.length).toBeGreaterThan(0);
    for (const r of changing) {
      for (const headers of [{}, { origin: 'https://attacker.example' }]) {
        const res = await app.inject({
          method: r.method as 'POST',
          url: concrete(r.url),
          headers,
          payload: {},
        });
        expect(res.statusCode, `${r.method} ${r.url} with ${JSON.stringify(headers)}`).toBe(403);
      }
    }
    await app.close();
  });

  it('refuses every staff route to a request without a session', async () => {
    const app = await buildServer({ db, logLevel: 'silent' });
    const staff = app.routeTable.filter((r) => r.access === 'user' && r.method !== 'HEAD');
    expect(staff.length).toBeGreaterThan(0);
    for (const r of staff) {
      for (const cookie of [undefined, 'se_session=AAAAAAAAAAAAAAAAAAAAAAAA']) {
        const res = await app.inject({
          method: r.method as 'GET',
          url: concrete(r.url),
          headers: { ...fromOurSite, ...(cookie ? { cookie } : {}) },
        });
        expect(res.statusCode, `${r.method} ${r.url}`).toBe(401);
      }
    }
    await app.close();
  });
});

describe('applyRouteAccess', () => {
  const response = { 200: z.object({ ok: z.boolean() }) };
  const route = (overrides: Partial<RouteOptions>): RouteOptions => ({
    method: 'GET',
    url: '/api/x',
    handler: () => Promise.resolve({ ok: true }),
    schema: { response },
    ...overrides,
  });

  it('refuses a route that does not declare its access', () => {
    expect(() => applyRouteAccess(route({}), {})).toThrow(RouteDeclarationError);
  });

  it('refuses a route without a response schema', () => {
    expect(() => applyRouteAccess(route({ config: { access: 'public' }, schema: {} }), {})).toThrow(
      /response schema/,
    );
  });

  it('refuses a protected route when its authenticator does not exist yet', () => {
    expect(() => applyRouteAccess(route({ config: { access: 'user' } }), {})).toThrow(
      /no 'user' authenticator/,
    );
  });

  it('lets a route that responds with a file skip the response schema, and no other', () => {
    expect(
      applyRouteAccess(route({ config: { access: 'public', file: true }, schema: {} }), {}),
    ).toBe('public');
    expect(() => applyRouteAccess(route({ config: { access: 'public' }, schema: {} }), {})).toThrow(
      /response schema/,
    );
  });

  it('checks access first: before the route’s own hooks, and before the body is read', () => {
    const authenticate = () => Promise.resolve();
    const own = () => Promise.resolve();
    const r = route({ config: { access: 'entry' }, onRequest: own });
    applyRouteAccess(r, { entry: authenticate });
    expect(r.onRequest).toEqual([authenticate, own]);
  });
});
