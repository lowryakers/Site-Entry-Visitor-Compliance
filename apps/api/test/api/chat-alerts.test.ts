// Chat host alerts (decision 0113), end to end against a receiver on this
// machine that answers for hooks.slack.com, chat.googleapis.com and a Teams
// Workflows host through a stubbed resolver: nothing reaches Slack, Microsoft
// or Google. Setup's connect and disconnect, Slack's round trip (a stubbed
// exchange), the address rules, encryption bound to the row, each alert in
// each service's format, the privacy allowlist, retries and giving up, a
// connection the service says is gone, email untouched by any of it, and the
// demo site never sending.
import { randomBytes, randomUUID } from 'node:crypto';
import {
  ChatAlertsState,
  ChatConnectResult,
  EntryConfig,
  SessionInfo,
  SignInResponse,
  SiteContent,
  SlackStart,
  type ChatService,
  type SignInRequest,
} from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { sql } from 'kysely';
import type pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { decryptChatUrl } from '../../src/chat/crypto.ts';
import { dispatchDueChat, MAX_ATTEMPTS, storeConnection } from '../../src/chat/deliveries.ts';
import type { ChatSettings, SlackGrant } from '../../src/chat/settings.ts';
import type { Database } from '../../src/db/database.ts';
import { withTenant } from '../../src/db/tenant.ts';
import { queueHostAlert } from '../../src/domain/hosts.ts';
import { hashToken } from '../../src/domain/tokens.ts';
import { dispatchDueEmails, sqlOutbox } from '../../src/email/dispatcher.ts';
import { buildServer } from '../../src/server.ts';
import { isPublicAddress } from '../../src/webhooks/address.ts';
import { nextIp, signUpAndSignIn, staffMemberOf, type SignedUp } from '../support/accounts.ts';
import { adminClient, createOrg, runtimeDatabase } from '../support/db.ts';
import { fromOurSite } from '../support/http.ts';
import { isolatedDatabase } from '../support/isolated.ts';
import { closeOutbox } from '../support/outbox.ts';
import { typeByKey, validSignIn } from '../support/sign-in.ts';
import { receiverResolver, startReceiver, type Receiver } from '../support/webhook-receiver.ts';

// Chat deliveries are claimed across every organization: a database of its own.
isolatedDatabase('chat_alerts');

const SLACK = 'hooks.slack.com';
const GOOGLE = 'chat.googleapis.com';
const TEAMS = 'prod-07.westus.logic.azure.com';

let db: Database;
let app: FastifyInstance;
let receiver: Receiver;
let settings: ChatSettings;
let admin: pg.Client;
const logged: { obj: object; msg: string }[] = [];
const log = {
  warn: (obj: object, msg: string) => logged.push({ obj, msg }),
  error: (obj: object, msg: string) => logged.push({ obj, msg }),
};
/** What the stubbed Slack exchange is asked, and what it answers next. */
const exchanged: { code: string; redirectUri: string }[] = [];
let nextGrant: SlackGrant | null = null;

beforeAll(async () => {
  db = runtimeDatabase();
  receiver = await startReceiver([SLACK, GOOGLE, TEAMS]);
  settings = {
    key: randomBytes(32),
    resolve: receiverResolver({
      [SLACK]: ['127.0.0.1'],
      [GOOGLE]: ['127.0.0.1'],
      [TEAMS]: ['127.0.0.1'],
      'prod-08.westus.logic.azure.com': ['20.42.0.8'],
      'default1.environment.api.powerplatform.com': ['20.42.0.9'],
      'inside.westus.logic.azure.com': ['10.1.2.3'],
    }),
    unsafeForTests: {
      allowAddress: (a) => a === '127.0.0.1' || isPublicAddress(a),
      ca: receiver.ca,
    },
    slack: {
      clientId: 'test-client-id',
      exchange: (code, redirectUri) => {
        exchanged.push({ code, redirectUri });
        return Promise.resolve(nextGrant);
      },
    },
  };
  app = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true, chatAlerts: settings });
  admin = await adminClient();
});
afterAll(async () => {
  await app.close();
  await receiver.close();
  await admin.end();
  await db.destroy();
  await closeOutbox();
});
beforeEach(() => {
  receiver.answer(200);
});

/** Runs the job until nothing more is due. */
async function dispatch(): Promise<void> {
  while ((await dispatchDueChat(db, settings, log)) > 0);
}

const call = (
  cookie: string,
  method: 'GET' | 'POST' | 'PUT' | 'DELETE',
  url: string,
  payload?: object,
) =>
  app.inject({
    method,
    url,
    headers: { ...fromOurSite, cookie },
    remoteAddress: nextIp(),
    ...(payload ? { payload } : {}),
  });

const stateOf = async (site: SignedUp) =>
  ChatAlertsState.parse((await call(site.cookie, 'GET', '/api/staff/chat-alerts')).json());

const paste = (site: SignedUp, service: 'teams' | 'google_chat', url: string) =>
  call(site.cookie, 'POST', '/api/staff/chat-alerts', { service, url });

const sessionOf = async (cookie: string) => {
  const token = cookie.split('=')[1] ?? '';
  const { rows } = await sql<{
    org_id: string;
    user_id: string;
  }>`SELECT org_id, user_id FROM app.resolve_session(${hashToken(token)})`.execute(db);
  const row = rows[0];
  if (!row) throw new Error('no session');
  return { orgId: row.org_id, userId: row.user_id };
};

/** A connection to the local receiver, saved the way Setup saves one (the address checks aside: it has a port). */
async function connectToReceiver(site: SignedUp, service: ChatService): Promise<string> {
  const actor = await sessionOf(site.cookie);
  const path = {
    slack: `https://${SLACK}:${receiver.port}/services/T0001/B0001/slacktoken${service}`,
    google_chat: `https://${GOOGLE}:${receiver.port}/v1/spaces/AAAA/messages?key=gkey&token=gchattoken`,
    teams: `https://${TEAMS}:${receiver.port}/workflows/abc/triggers/manual/paths/invoke?sig=teamssig`,
  }[service];
  await withTenant(db, actor.orgId, (tx) =>
    storeConnection(tx, settings, actor, {
      service,
      url: path,
      ...(service === 'slack' ? { channel: '#gate', workspace: 'North Foods' } : {}),
    }),
  );
  return path;
}

const config = async (site: SignedUp) =>
  EntryConfig.parse(
    (await app.inject({ method: 'GET', url: `/api/entry/${site.entryToken}` })).json(),
  );

const signIn = async (site: SignedUp, request: SignInRequest) => {
  const res = await app.inject({
    method: 'POST',
    url: `/api/entry/${site.entryToken}/visits`,
    headers: fromOurSite,
    remoteAddress: nextIp(),
    payload: request,
  });
  return SignInResponse.parse(res.json());
};

/** The requests one service got, by its host name. */
const bodiesTo = (host: string) =>
  receiver.received.filter((r) => String(r.headers.host ?? '').startsWith(host)).map((r) => r.body);

describe('Setup, Integrations', () => {
  it('is on with CHAT_ALERTS_KEY alone, and off (404, no flag) without it', async () => {
    const site = await signUpAndSignIn(app);
    const me = SessionInfo.parse((await call(site.cookie, 'GET', '/api/me')).json());
    // On here, with no webhook key: the two are separate.
    expect(me).toMatchObject({ chatAlerts: true, webhooks: false });
    expect(await stateOf(site)).toEqual({ connections: [], slackAvailable: true, deliveries: [] });

    const off = await buildServer({ db, logLevel: 'silent', allowDraftPacks: true });
    try {
      const other = await signUpAndSignIn(off);
      const res = await off.inject({
        method: 'GET',
        url: '/api/staff/chat-alerts',
        headers: { cookie: other.cookie },
      });
      expect(res.statusCode).toBe(404);
      const offMe = SessionInfo.parse(
        (
          await off.inject({ method: 'GET', url: '/api/me', headers: { cookie: other.cookie } })
        ).json(),
      );
      expect(offMe.chatAlerts).toBe(false);
    } finally {
      await off.close();
    }

    // Without Slack's id and secret: no Slack button, and its routes are 404.
    const noSlack = await buildServer({
      db,
      logLevel: 'silent',
      chatAlerts: { ...settings, slack: null },
    });
    try {
      const other = await signUpAndSignIn(noSlack);
      const state = await noSlack.inject({
        method: 'GET',
        url: '/api/staff/chat-alerts',
        headers: { cookie: other.cookie },
      });
      expect(ChatAlertsState.parse(state.json()).slackAvailable).toBe(false);
      const start = await noSlack.inject({
        method: 'POST',
        url: '/api/staff/chat-alerts/slack/start',
        headers: { ...fromOurSite, cookie: other.cookie },
      });
      expect(start.statusCode).toBe(404);
    } finally {
      await noSlack.close();
    }
  });

  it('is for owners and admins with every location: staff and location-scoped admins are refused', async () => {
    const site = await signUpAndSignIn(app);
    const staff = await staffMemberOf(db, site);
    for (const [method, url, body] of [
      ['GET', '/api/staff/chat-alerts', undefined],
      ['POST', '/api/staff/chat-alerts', { service: 'teams', url: 'https://x.logic.azure.com/a' }],
      ['DELETE', '/api/staff/chat-alerts/teams', undefined],
      ['POST', '/api/staff/chat-alerts/teams/test', { language: 'en' }],
      ['POST', '/api/staff/chat-alerts/slack/start', undefined],
      ['GET', '/api/staff/chat-alerts/slack/callback?state=x&code=y', undefined],
    ] as const)
      expect((await call(staff, method, url, body)).statusCode, `${method} ${url}`).toBe(403);

    // An admin given one of two locations (decision 0106).
    const added = await call(site.cookie, 'POST', '/api/locations', {
      key: randomUUID(),
      name: 'Dock B',
      timezone: 'America/Denver',
    });
    expect(added.statusCode).toBe(200);
    const dock =
      added
        .json<{ locations: { id: string; name: string }[] }>()
        .locations.find((l) => l.name === 'Dock B')?.id ?? '';
    const scoped = await staffMemberOf(db, site, 'admin');
    const { userId } = await sessionOf(scoped);
    const scope = await app.inject({
      method: 'PUT',
      url: `/api/staff/team/${userId}`,
      headers: { ...fromOurSite, cookie: site.cookie },
      payload: { role: 'admin', locations: [dock] },
    });
    expect(scope.statusCode, scope.body).toBe(200);
    for (const [method, url, body] of [
      ['GET', '/api/staff/chat-alerts', undefined],
      ['POST', '/api/staff/chat-alerts', { service: 'teams', url: 'https://x.logic.azure.com/a' }],
      ['DELETE', '/api/staff/chat-alerts/teams', undefined],
      ['POST', '/api/staff/chat-alerts/teams/test', { language: 'en' }],
      ['POST', '/api/staff/chat-alerts/slack/start', undefined],
      ['GET', '/api/staff/chat-alerts/slack/callback?state=x&code=y', undefined],
    ] as const)
      expect((await call(scoped, method, url, body)).statusCode, `${method} ${url}`).toBe(403);
    // An admin with every location may.
    expect(
      (await call(await staffMemberOf(db, site, 'admin'), 'GET', '/api/staff/chat-alerts'))
        .statusCode,
    ).toBe(200);
  });

  it('takes a Teams Workflows or Google Chat address, and refuses anything else with a reason', async () => {
    const site = await signUpAndSignIn(app);
    for (const [service, url, reason] of [
      [
        'teams',
        'https://contoso.webhook.office.com/webhookb2/abc/IncomingWebhook/def',
        'retired_teams_connector',
      ],
      ['teams', 'http://contoso.webhook.office.com/webhookb2/abc', 'retired_teams_connector'],
      ['teams', 'https://outlook.office.com/webhook/abc', 'retired_teams_connector'],
      ['teams', 'http://prod-08.westus.logic.azure.com/workflows/a', 'not_https'],
      ['teams', 'https://logic.azure.com/workflows/a', 'wrong_host'],
      ['teams', 'https://evil-logic.azure.com.example.net/workflows/a', 'wrong_host'],
      ['teams', 'https://prod-08.westus.logic.azure.com:8443/workflows/a', 'wrong_host'],
      ['teams', 'https://inside.westus.logic.azure.com/workflows/a', 'private_address'],
      ['teams', 'https://u:p@prod-08.westus.logic.azure.com/workflows/a', 'has_credentials'],
      ['teams', `https://${GOOGLE}/v1/spaces/AAAA/messages`, 'wrong_host'],
      ['google_chat', 'https://chat.googleapis.com/v2/spaces/AAAA/messages', 'wrong_host'],
      ['google_chat', 'http://chat.googleapis.com/v1/spaces/AAAA/messages', 'not_https'],
      ['google_chat', 'https://hooks.slack.com/services/T/B/X', 'wrong_host'],
      ['google_chat', 'https://10.0.0.5/v1/spaces/AAAA/messages', 'wrong_host'],
      ['google_chat', 'chat space', 'not_an_address'],
    ] as const) {
      const res = await paste(site, service, url);
      expect(ChatConnectResult.parse(res.json()), url).toEqual({ saved: false, reason });
    }
    expect((await stateOf(site)).connections).toEqual([]);

    // :443 is the standard port: accepted, as Teams often writes it.
    const teams = ChatConnectResult.parse(
      (
        await paste(
          site,
          'teams',
          'https://prod-08.westus.logic.azure.com:443/workflows/a1/triggers/manual/paths/invoke?sig=teamsSECRET',
        )
      ).json(),
    );
    const powerPlatform = ChatConnectResult.parse(
      (
        await paste(
          site,
          'teams',
          'https://default1.environment.api.powerplatform.com/powerautomate/automations/direct/workflows/b2/triggers/manual/paths/invoke?sig=ppSECRET',
        )
      ).json(),
    );
    expect(powerPlatform.saved).toBe(true);
    expect(teams.saved).toBe(true);
    // A Google Chat space resolves to the test receiver here: allowed by the test door.
    const google = ChatConnectResult.parse(
      (
        await paste(
          site,
          'google_chat',
          `https://${GOOGLE}/v1/spaces/AAAA/messages?key=k&token=gSECRET`,
        )
      ).json(),
    );
    if (!google.saved) throw new Error('google refused');
    // One per service: the second Teams address replaced the first. Host only, never the path or token.
    expect(google.state.connections.map((c) => [c.service, c.host])).toEqual([
      ['teams', 'default1.environment.api.powerplatform.com'],
      ['google_chat', GOOGLE],
    ]);
    expect(JSON.stringify(await stateOf(site))).not.toMatch(/SECRET|sig=|token=/);
  });

  it('stores each address encrypted and bound to its row, never in the clear', async () => {
    const site = await signUpAndSignIn(app);
    const url =
      'https://prod-08.westus.logic.azure.com/workflows/bound/triggers/manual/paths/invoke?sig=BOUNDsecret';
    expect(ChatConnectResult.parse((await paste(site, 'teams', url)).json()).saved).toBe(true);
    const { orgId } = await sessionOf(site.cookie);
    const { rows } = await admin.query<{ id: string; url_ciphertext: string; row: string }>(
      `SELECT id, url_ciphertext, row_to_json(c)::text AS row FROM chat_connections c WHERE org_id = $1`,
      [orgId],
    );
    const [row] = rows;
    if (!row) throw new Error('no connection');
    expect(rows.some((r) => /BOUNDsecret|workflows\/bound/.test(r.row))).toBe(false);
    expect(decryptChatUrl(settings.key, row.url_ciphertext, { orgId, connectionId: row.id })).toBe(
      url,
    );
    // Moved to another row, another site, or read with another key: it does not open.
    expect(() =>
      decryptChatUrl(settings.key, row.url_ciphertext, { orgId, connectionId: randomUUID() }),
    ).toThrow();
    expect(() =>
      decryptChatUrl(settings.key, row.url_ciphertext, {
        orgId: randomUUID(),
        connectionId: row.id,
      }),
    ).toThrow();
    expect(() =>
      decryptChatUrl(randomBytes(32), row.url_ciphertext, { orgId, connectionId: row.id }),
    ).toThrow();
  });

  it('records connect, replace, disconnect and test sends with the service and host only', async () => {
    const site = await signUpAndSignIn(app);
    const { orgId } = await sessionOf(site.cookie);
    await paste(
      site,
      'teams',
      'https://prod-08.westus.logic.azure.com/workflows/x/triggers/manual/paths/invoke?sig=AUDITsecret',
    );
    await paste(
      site,
      'teams',
      'https://prod-08.westus.logic.azure.com/workflows/y/triggers/manual/paths/invoke?sig=AUDITsecret2',
    );
    await call(site.cookie, 'POST', '/api/staff/chat-alerts/teams/test', { language: 'en' });
    await call(site.cookie, 'DELETE', '/api/staff/chat-alerts/teams');
    const { rows } = await admin.query<{ action: string; data: object }>(
      `SELECT action, data FROM audit_log WHERE org_id = $1 AND subject_type = 'chat_connection' ORDER BY id`,
      [orgId],
    );
    expect(rows.map((r) => r.action)).toEqual([
      'chat.connected',
      'chat.replaced',
      'chat.connected_again',
      'chat.test_sent',
      'chat.disconnected',
    ]);
    for (const r of rows)
      expect(r.data).toEqual({ service: 'teams', host: 'prod-08.westus.logic.azure.com' });
    expect(JSON.stringify(rows)).not.toMatch(/AUDITsecret|workflows|sig/);
  });
});

describe('Slack, one click', () => {
  const start = async (cookie: string) => {
    const res = await call(cookie, 'POST', '/api/staff/chat-alerts/slack/start');
    expect(res.statusCode, res.body).toBe(200);
    const url = new URL(SlackStart.parse(res.json()).url);
    return { url, state: url.searchParams.get('state') ?? '' };
  };
  const callback = (cookie: string, query: Record<string, string>) =>
    app.inject({
      method: 'GET',
      url: `/api/staff/chat-alerts/slack/callback?${new URLSearchParams(query).toString()}`,
      headers: { cookie },
      remoteAddress: nextIp(),
    });

  it('sends the owner to Slack, and on Allow saves the channel’s webhook and shows where', async () => {
    const site = await signUpAndSignIn(app);
    const { url, state } = await start(site.cookie);
    expect(`${url.origin}${url.pathname}`).toBe('https://slack.com/oauth/v2/authorize');
    expect(url.searchParams.get('client_id')).toBe('test-client-id');
    expect(url.searchParams.get('scope')).toBe('incoming-webhook');
    expect(url.searchParams.get('redirect_uri')).toBe(
      'http://localhost:5173/api/staff/chat-alerts/slack/callback',
    );
    expect(state).toMatch(/^[A-Za-z0-9_-]{43}$/);
    // Only the state's hash is stored.
    const { rows } = await admin.query<{ row: string }>(
      'SELECT row_to_json(s)::text AS row FROM chat_oauth_states s',
    );
    expect(rows.some((r) => r.row.includes(state))).toBe(false);

    nextGrant = {
      url: `https://${SLACK}/services/T1/B1/slackSECRET`,
      channel: '#front-gate',
      workspace: 'North Foods',
    };
    const res = await callback(site.cookie, { state, code: 'good-code' });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe('/app/setup?chat=slack_connected#integrations');
    expect(exchanged.at(-1)).toEqual({
      code: 'good-code',
      redirectUri: 'http://localhost:5173/api/staff/chat-alerts/slack/callback',
    });
    const { connections } = await stateOf(site);
    expect(connections).toMatchObject([
      {
        service: 'slack',
        host: SLACK,
        channel: '#front-gate',
        workspace: 'North Foods',
        needsReconnect: false,
      },
    ]);
    expect(res.body).not.toContain('slackSECRET');

    // Used once: the same state again changes nothing.
    nextGrant = { url: `https://${SLACK}/services/T1/B1/other`, channel: '#other', workspace: 'X' };
    const calls = exchanged.length;
    const again = await callback(site.cookie, { state, code: 'good-code' });
    expect(again.headers.location).toBe('/app/setup?chat=slack_failed#integrations');
    expect(exchanged.length).toBe(calls);
    expect((await stateOf(site)).connections[0]?.channel).toBe('#front-gate');

    // Disconnect removes it.
    const after = ChatAlertsState.parse(
      (await call(site.cookie, 'DELETE', '/api/staff/chat-alerts/slack')).json(),
    );
    expect(after.connections).toEqual([]);
  });

  it('refuses a wrong, someone else’s, expired or made-up state, and changes nothing', async () => {
    const site = await signUpAndSignIn(app);
    const other = await staffMemberOf(db, site, 'admin');
    nextGrant = { url: `https://${SLACK}/services/T1/B1/x`, channel: '#c', workspace: 'W' };
    const calls = exchanged.length;
    // Made up.
    expect((await callback(site.cookie, { state: 'made-up', code: 'c' })).headers.location).toBe(
      '/app/setup?chat=slack_failed#integrations',
    );
    // Started by another admin of the same site.
    const theirs = await start(other);
    expect((await callback(site.cookie, { state: theirs.state, code: 'c' })).headers.location).toBe(
      '/app/setup?chat=slack_failed#integrations',
    );
    // Started at another site.
    const elsewhere = await start((await signUpAndSignIn(app)).cookie);
    expect(
      (await callback(site.cookie, { state: elsewhere.state, code: 'c' })).headers.location,
    ).toBe('/app/setup?chat=slack_failed#integrations');
    // Past its ten minutes.
    const late = await start(site.cookie);
    await admin.query(
      `UPDATE chat_oauth_states SET created_at = now() - interval '11 minutes', expires_at = now() - interval '1 minute'
        WHERE state_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`,
      [late.state],
    );
    expect((await callback(site.cookie, { state: late.state, code: 'c' })).headers.location).toBe(
      '/app/setup?chat=slack_failed#integrations',
    );
    // No state at all.
    expect((await callback(site.cookie, { code: 'c' })).headers.location).toBe(
      '/app/setup?chat=slack_failed#integrations',
    );
    expect(exchanged.length).toBe(calls);
    expect((await stateOf(site)).connections).toEqual([]);
  });

  it('takes Cancel on Slack’s side plainly, with no change', async () => {
    const site = await signUpAndSignIn(app);
    const { state } = await start(site.cookie);
    const calls = exchanged.length;
    const res = await callback(site.cookie, { state, error: 'access_denied' });
    expect(res.headers.location).toBe('/app/setup?chat=slack_cancelled#integrations');
    expect(exchanged.length).toBe(calls);
    expect((await stateOf(site)).connections).toEqual([]);
  });

  it('keeps only a Slack webhook address, through the same address checks', async () => {
    const site = await signUpAndSignIn(app);
    for (const grant of [
      { url: 'https://evil.example.com/services/T/B/X', channel: '#c', workspace: 'W' },
      { url: 'http://hooks.slack.com/services/T/B/X', channel: '#c', workspace: 'W' },
      { url: 'https://hooks.slack.com/other/T/B/X', channel: '#c', workspace: 'W' },
      null,
    ]) {
      nextGrant = grant;
      const { state } = await start(site.cookie);
      const res = await callback(site.cookie, { state, code: 'c' });
      expect(res.headers.location, JSON.stringify(grant)).toBe(
        '/app/setup?chat=slack_failed#integrations',
      );
    }
    expect((await stateOf(site)).connections).toEqual([]);
  });
});

/** A site with all three services connected to the receiver, and a Spanish-speaking host. */
async function connectedSite(name: string, language: 'en' | 'es' = 'es') {
  const site = await signUpAndSignIn(app, name);
  for (const s of ['slack', 'teams', 'google_chat'] as const) await connectToReceiver(site, s);
  const content = SiteContent.parse(
    (
      await call(site.cookie, 'POST', '/api/staff/hosts', {
        name: 'Luz Ortega',
        email: `luz-${randomUUID().slice(0, 8)}@example.com`,
        language,
      })
    ).json(),
  );
  const luz = content.hosts.find((h) => h.name === 'Luz Ortega');
  if (!luz) throw new Error('no host');
  return { site, luz };
}

describe('alerts', () => {
  it('posts each alert to every connected chat, in each one’s format and the host’s language', async () => {
    const { site, luz } = await connectedSite('Chat Foods');
    const last = `Diaz${Date.now()}`;
    const contractor = typeByKey(await config(site), 'contractor');
    const request = validSignIn(contractor, 'en', {
      firstName: 'Rosa',
      lastName: last,
      company: 'Diaz Electric',
    });
    expect((await signIn(site, { ...request, hostId: luz.id })).outcome).toBe('signed_in');
    await dispatch();
    const [slack] = bodiesTo(SLACK).filter((b) => b.includes(last));
    const [google] = bodiesTo(GOOGLE).filter((b) => b.includes(last));
    const [teams] = bodiesTo(TEAMS).filter((b) => b.includes(last));
    if (!slack || !google || !teams) throw new Error('not every service got it');
    const slackBody = JSON.parse(slack) as { text: string; mrkdwn: boolean };
    expect(slackBody.mrkdwn).toBe(false);
    expect(slackBody.text).toMatch(
      new RegExp(
        `^Rosa ${last} \\(Diaz Electric\\), contratista, se registró en Plant 1 a las .+ y está aquí para reunirse con Luz Ortega\\.\\nNo entregó un certificado de seguro\\.`,
      ),
    );
    expect(JSON.parse(google)).toEqual({
      text: expect.stringContaining('se registró en Plant 1') as unknown,
    });
    const card = JSON.parse(teams) as {
      type: string;
      attachments: { contentType: string; content: { type: string; body: { text: string }[] } }[];
    };
    expect(card.type).toBe('message');
    expect(card.attachments[0]?.contentType).toBe('application/vnd.microsoft.card.adaptive');
    expect(card.attachments[0]?.content.type).toBe('AdaptiveCard');
    expect(card.attachments[0]?.content.body[0]?.text).toContain('se registró en Plant 1');
    const state = await stateOf(site);
    expect(state.deliveries.map((d) => [d.service, d.kind, d.alert, d.status]).sort()).toEqual(
      [
        ['google_chat', 'alert', 'arrived', 'delivered'],
        ['slack', 'alert', 'arrived', 'delivered'],
        ['teams', 'alert', 'arrived', 'delivered'],
      ].sort(),
    );
  });

  it('sends a test message from Setup', async () => {
    const site = await signUpAndSignIn(app, 'Test Message Foods');
    await connectToReceiver(site, 'google_chat');
    const res = await call(site.cookie, 'POST', '/api/staff/chat-alerts/google_chat/test', {
      language: 'es',
    });
    expect(res.statusCode, res.body).toBe(200);
    await dispatch();
    expect(
      bodiesTo(GOOGLE).some(
        (b) => b.includes('Mensaje de prueba de Entrisa') && b.includes('Test Message Foods'),
      ),
    ).toBe(true);
    expect((await stateOf(site)).deliveries[0]).toMatchObject({
      kind: 'test',
      status: 'delivered',
    });
    // Nothing connected for Slack: nothing to test.
    expect(
      (await call(site.cookie, 'POST', '/api/staff/chat-alerts/slack/test', { language: 'en' }))
        .statusCode,
    ).toBe(404);
  });
});

describe('privacy (decisions 0017, 0021, 0091)', () => {
  it.each(['en', 'es'] as const)(
    'never sends a screening answer, the reason for a stop, a phone or an email to any chat (host in %s)',
    async (language) => {
      const { site, luz } = await connectedSite(`Private Foods ${language}`, language);
      const before = receiver.received.length;
      const c = await config(site);
      const tag = `${Date.now()}`;
      const phone = '801 555 0199';
      const email = `zq-private-${tag}@example.com`;
      const secretText = `ZQ-SECRET-ANSWER-${tag}`;
      const withSecrets = (r: SignInRequest): SignInRequest => {
        const type = c.visitorTypes.find((t) => t.id === r.visitorTypeId);
        const answers = { ...r.answers };
        for (const q of type?.questions ?? [])
          if (q.type === 'text' && q.key in answers) answers[q.key] = secretText;
        return { ...r, answers, hostId: luz.id };
      };
      const person = (first: string) => ({
        firstName: first,
        lastName: `Priv${tag}`,
        company: 'Quiet Co',
        phone,
        email,
      });

      // 1. Arrives, with distinctive answers, phone and email.
      const contractor = typeByKey(c, 'contractor');
      const arrived = withSecrets(validSignIn(contractor, 'en', person('Arlo')));
      expect((await signIn(site, arrived)).outcome).toBe('signed_in');
      // 2. Stopped at screening (illness: yes).
      const guest = typeByKey(c, 'guest');
      const ill = withSecrets(validSignIn(guest, 'en', person('Ines')));
      expect(
        (await signIn(site, { ...ill, answers: { ...ill.answers, illness: 'yes' } })).outcome,
      ).toBe('blocked');
      // 3. Stopped for a missing certificate, at a site that blocks on documents.
      const blocking = await call(site.cookie, 'PUT', '/api/staff/settings', {
        expiredDocuments: 'block',
        retentionYears: 2,
      });
      expect(blocking.statusCode, blocking.body).toBe(200);
      const noCert = withSecrets(validSignIn(contractor, 'en', person('Cora')));
      expect((await signIn(site, noCert)).outcome).toBe('blocked');

      await dispatch();
      const sent = receiver.received
        .slice(before)
        .map((r) => ({ host: String(r.headers.host ?? ''), body: r.body }));
      // Three alerts to each of three services.
      for (const host of [SLACK, GOOGLE, TEAMS])
        expect(
          sent.filter((s) => s.host.startsWith(host)),
          host,
        ).toHaveLength(3);
      const all = sent.map((s) => s.body).join('\n');
      // Who arrived, and who is waiting: the names are there.
      for (const first of ['Arlo', 'Ines', 'Cora']) expect(all).toContain(first);
      // Never an answer, a phone, an email.
      expect(all).not.toContain(secretText);
      expect(all).not.toContain(email);
      expect(all).not.toMatch(/zq-private|801.?555.?0199|8015550199/i);
      // Never the question or why someone was stopped.
      const stopped = sent.filter((s) => /Ines|Cora/.test(s.body));
      expect(stopped).toHaveLength(6);
      for (const s of stopped) {
        expect(s.body).toMatch(
          /could not|did not let them in|no le permitió entrar|esperando en la entrada/,
        );
        expect(s.body).not.toMatch(
          /illness|ill\b|sick|enferm|fever|fiebre|insurance|certificate|certificado|seguro|screen|document/i,
        );
      }
      // Nothing about the guest's questions, by key or by wording, in either language,
      // nor the message a stopped visitor was shown.
      for (const q of guest.questions) {
        expect(all).not.toContain(`"${q.key}"`);
        for (const words of [q.label, 'blockedMessage' in q ? q.blockedMessage : undefined])
          for (const text of Object.values(words ?? {}))
            if (typeof text === 'string' && text) expect(all).not.toContain(text.slice(0, 30));
      }
    },
  );

  it('escapes what a visitor typed so it cannot become a link, a mention or formatting', async () => {
    const { site, luz } = await connectedSite('Escape Foods');
    const before = receiver.received.length;
    const visitor = typeByKey(await config(site), 'guest');
    const request = validSignIn(visitor, 'en', {
      firstName: '<!channel> *Bold*',
      lastName: '[click](https://evil.example.com) <@U123> _x_',
      company: 'A&B <https://evil.example.com|Pay here> users/all',
    });
    expect((await signIn(site, { ...request, hostId: luz.id })).outcome).toBe('signed_in');
    await dispatch();
    const sent = receiver.received.slice(before);
    const slack = sent.find((r) => String(r.headers.host ?? '').startsWith(SLACK));
    const google = sent.find((r) => String(r.headers.host ?? '').startsWith(GOOGLE));
    const teams = sent.find((r) => String(r.headers.host ?? '').startsWith(TEAMS));
    if (!slack || !google || !teams) throw new Error('missing');
    const slackText = (JSON.parse(slack.body) as { text: string }).text;
    expect(slackText).toContain('&lt;!channel&gt;');
    expect(slackText).toContain('A&amp;B');
    expect(slackText).not.toMatch(/<!channel>|<@U123>|<https?:/);
    const googleText = (JSON.parse(google.body) as { text: string }).text;
    expect(googleText).not.toMatch(/[<>*_`~]/);
    const teamsText = JSON.stringify(JSON.parse(teams.body));
    expect(teamsText).not.toMatch(/\[click\]\(|\*Bold\*|_x_/);
    // No address anywhere can be followed: evil.example.com is not a link in any of them.
    for (const r of [slack, google, teams]) expect(r.body).not.toContain('evil.example.com');
  });
});

describe('delivery', () => {
  it('leaves email alone when chat fails, keeps the email’s data only while chat waits, then clears it', async () => {
    const { site, luz } = await connectedSite('Email First Foods');
    receiver.answer(500);
    const visitor = typeByKey(await config(site), 'guest');
    const last = `Mail${Date.now()}`;
    expect(
      (
        await signIn(site, {
          ...validSignIn(visitor, 'en', { firstName: 'Eva', lastName: last }),
          hostId: luz.id,
        })
      ).outcome,
    ).toBe('signed_in');
    await dispatch();
    expect((await stateOf(site)).deliveries.every((d) => d.status === 'retrying')).toBe(true);
    // The email goes out exactly as before.
    const sentEmails: { to: string; subject: string }[] = [];
    await dispatchDueEmails(
      sqlOutbox(db),
      {
        send: (e) => {
          sentEmails.push({ to: e.to, subject: e.subject });
          return Promise.resolve();
        },
      },
      log,
      100,
    );
    expect(sentEmails.find((e) => e.to === luz.email)?.subject).toContain(`Eva ${last}`);
    const emailRow = async () =>
      (
        await admin.query<{ sent: boolean; data: object }>(
          `SELECT sent_at IS NOT NULL AS sent, data FROM outbound_emails WHERE to_address = $1`,
          [luz.email],
        )
      ).rows[0];
    // Sent, its data kept for the chats still waiting.
    expect(await emailRow()).toMatchObject({ sent: true, data: { visitorName: `Eva ${last}` } });
    // The chats go through on their next try; the claim after clears the data.
    receiver.answer(200);
    await admin.query(
      `UPDATE chat_deliveries SET next_attempt_at = now() WHERE delivered_at IS NULL AND failed_at IS NULL`,
    );
    await dispatch();
    expect((await stateOf(site)).deliveries.every((d) => d.status === 'delivered')).toBe(true);
    await dispatchDueChat(db, settings, log);
    expect(await emailRow()).toEqual({ sent: true, data: {} });
  });

  it('retries with growing gaps, keeps only the status, and gives up after the last try', async () => {
    const site = await signUpAndSignIn(app, 'Retry Foods');
    await connectToReceiver(site, 'teams');
    receiver.answer(500);
    const host = (await config(site)).site.hosts[0]?.id ?? '';
    const last = `Retry${Date.now()}`;
    await signIn(site, {
      ...validSignIn(typeByKey(await config(site), 'driver'), 'en', {
        firstName: 'Ray',
        lastName: last,
      }),
      hostId: host,
    });
    await dispatch();
    const [d] = (await stateOf(site)).deliveries;
    expect(d).toMatchObject({
      status: 'retrying',
      attempts: 1,
      responseCode: 500,
      problem: 'status',
    });
    const gap = async () =>
      (
        await admin.query<{ minutes: number }>(
          `SELECT round(extract(epoch FROM next_attempt_at - last_attempt_at) / 60)::int AS minutes FROM chat_deliveries WHERE id = $1`,
          [d?.id],
        )
      ).rows[0]?.minutes;
    expect(await gap()).toBe(1);
    const due = () =>
      admin.query(`UPDATE chat_deliveries SET next_attempt_at = now() WHERE id = $1`, [d?.id]);
    await due();
    await dispatch();
    expect(await gap()).toBe(2);
    await due();
    await dispatch();
    expect(await gap()).toBe(4);
    await admin.query(
      `UPDATE chat_deliveries SET attempts = $2, next_attempt_at = now() WHERE id = $1`,
      [d?.id, MAX_ATTEMPTS - 1],
    );
    await dispatch();
    expect((await stateOf(site)).deliveries[0]).toMatchObject({
      status: 'failed',
      attempts: MAX_ATTEMPTS,
      responseCode: 500,
    });
    const tries = bodiesTo(TEAMS).filter((b) => b.includes(last)).length;
    receiver.answer(200);
    await due();
    await dispatch();
    expect(bodiesTo(TEAMS).filter((b) => b.includes(last)).length).toBe(tries);
    // Logged with the host, never the address's path or token, nor the message.
    const lines = JSON.stringify(logged);
    expect(lines).toContain('chat delivery failed');
    expect(lines).not.toMatch(/workflows|sig=|teamssig|slacktoken|gchattoken|Ray Retry/);
  });

  it('stops for good on 404 or 410, marks the connection to reconnect, and queues nothing more for it', async () => {
    for (const status of [404, 410]) {
      const { site, luz } = await connectedSite(`Gone ${status} Foods`);
      const visitor = typeByKey(await config(site), 'guest');
      // Two alerts waiting; the service answers that the address is gone.
      await signIn(site, { ...validSignIn(visitor, 'en'), hostId: luz.id });
      await signIn(site, { ...validSignIn(visitor, 'en'), hostId: luz.id });
      receiver.answer(status);
      await dispatchDueChat(db, settings, log);
      receiver.answer(200);
      await dispatch();
      const state = await stateOf(site);
      expect(state.connections.every((c) => c.needsReconnect)).toBe(true);
      expect(state.deliveries.some((d) => d.problem === 'gone' && d.status === 'failed')).toBe(
        true,
      );
      expect(state.deliveries.every((d) => d.status === 'failed' || d.status === 'not_sent')).toBe(
        true,
      );
      // A new arrival queues nothing for a connection that needs reconnecting.
      const count = state.deliveries.length;
      await signIn(site, { ...validSignIn(visitor, 'en'), hostId: luz.id });
      expect((await stateOf(site)).deliveries).toHaveLength(count);
      // Connecting again starts clean.
      await connectToReceiver(site, 'slack');
      expect(
        (await stateOf(site)).connections.find((c) => c.service === 'slack')?.needsReconnect,
      ).toBe(false);
    }
  });

  it('does not send what was waiting once a connection is removed', async () => {
    const { site, luz } = await connectedSite('Removed Foods');
    const last = `Removed${Date.now()}`;
    await signIn(site, {
      ...validSignIn(typeByKey(await config(site), 'guest'), 'en', {
        firstName: 'Rem',
        lastName: last,
      }),
      hostId: luz.id,
    });
    for (const s of ['slack', 'teams', 'google_chat'])
      await call(site.cookie, 'DELETE', `/api/staff/chat-alerts/${s}`);
    await dispatch();
    expect(receiver.received.some((r) => r.body.includes(last))).toBe(false);
    expect((await stateOf(site)).deliveries.map((d) => d.status)).toEqual([
      'not_sent',
      'not_sent',
      'not_sent',
    ]);
  });

  it('offline sign-ins tell no host, by email or chat', async () => {
    // queueHostAlert is the one place alerts are made; the offline path never calls it.
    const { readFileSync } = await import('node:fs');
    const offline = readFileSync(
      new URL('../../src/domain/offline-sign-in.ts', import.meta.url),
      'utf8',
    );
    expect(offline).not.toMatch(/queueHostAlert|queueChatAlerts|hostAlert/);
  });
});

describe('the demo site (decision 0049)', () => {
  it('never queues, claims or sends a chat alert', async () => {
    const orgId = await createOrg(db);
    await sql`SELECT app.mark_demo_organization(${orgId})`.execute(db);
    const userId = randomUUID();
    const connectionId = randomUUID();
    await admin.query('BEGIN');
    await admin.query("SET LOCAL session_replication_role = 'replica'");
    await admin.query(
      `INSERT INTO users (id, org_id, email, name, role) VALUES ($1, $2, $3, 'Demo', 'owner')`,
      [userId, orgId, `${userId.slice(0, 8)}@example.com`],
    );
    await admin.query(
      `INSERT INTO chat_connections (id, org_id, service, url_ciphertext, url_host, created_by)
       VALUES ($1, $2, 'google_chat', 'v1.aXY.dGFn.c2VhbGVk', 'chat.googleapis.com', $3)`,
      [connectionId, orgId, userId],
    );
    await admin.query('COMMIT');
    const locationId = await withTenant(
      db,
      orgId,
      async (tx) =>
        (
          await tx
            .insertInto('locations')
            .values({ org_id: orgId, name: 'Demo plant', timezone: 'UTC' })
            .returning('id')
            .executeTakeFirstOrThrow()
        ).id,
    );
    // An alert at the demo: no email, so no chat delivery.
    await withTenant(db, orgId, (tx) =>
      queueHostAlert(
        tx,
        { orgId, locationId },
        { id: randomUUID(), name: 'Demo Host', email: 'demo-host@example.com', language: 'en' },
        { name: 'Demo Visitor', company: null, visitorType: { en: 'Visitor' } },
        { outcome: 'stopped' },
      ),
    );
    expect(
      await withTenant(db, orgId, (tx) => tx.selectFrom('chat_deliveries').selectAll().execute()),
    ).toEqual([]);
    // A row put there by hand is never claimed, and nothing reaches the receiver.
    const before = receiver.received.length;
    await withTenant(db, orgId, (tx) =>
      tx
        .insertInto('chat_deliveries')
        .values({ org_id: orgId, connection_id: connectionId, kind: 'test', language: 'en' })
        .execute(),
    );
    await dispatch();
    const [row] = await withTenant(db, orgId, (tx) =>
      tx.selectFrom('chat_deliveries').select(['attempts', 'delivered_at']).execute(),
    );
    expect(row).toEqual({ attempts: 0, delivered_at: null });
    expect(receiver.received.length).toBe(before);
  });
});
