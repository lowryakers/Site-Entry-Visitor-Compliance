// Setup, Integrations: host alerts in chat (decision 0113). An owner sees
// Slack, Microsoft Teams and Google Chat, is sent to Slack's own screen by
// "Connect Slack", is told plainly how the round trip went, and gets a plain
// reason, in their language, for an address that is not the right kind.
// Connected and failing states are shown from fake connections. Checked in
// English and Spanish for WCAG 2.2 AA, sideways scrolling and field edges;
// screenshots are saved for review (apps/web/.e2e/screenshots/).
//
// No request reaches Slack, Microsoft or Google: every request to slack.com
// is answered in the browser, the addresses pasted are refused before any
// lookup, and the connected states are answers made up here.
import { mkdirSync } from 'node:fs';
import type { ChatAlertsState } from '@app/shared';
import type { Language } from '@app/shared/locale';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

const at = (minutesAgo: number) => new Date(Date.now() - minutesAgo * 60_000).toISOString();
const id = (n: number) => `00000000-0000-4000-8000-00000000000${n}`;

/** Slack in #front-gate, Teams and Google Chat working; three messages delivered. */
const CONNECTED: ChatAlertsState = {
  slackAvailable: true,
  connections: [
    {
      id: id(1),
      service: 'slack',
      host: 'hooks.slack.com',
      channel: '#front-gate',
      workspace: 'North Foods',
      createdAt: at(90),
      needsReconnect: false,
    },
    {
      id: id(2),
      service: 'teams',
      host: 'prod-07.westus.logic.azure.com',
      channel: null,
      workspace: null,
      createdAt: at(80),
      needsReconnect: false,
    },
    {
      id: id(3),
      service: 'google_chat',
      host: 'chat.googleapis.com',
      channel: null,
      workspace: null,
      createdAt: at(70),
      needsReconnect: false,
    },
  ],
  deliveries: [
    {
      id: id(4),
      service: 'slack',
      kind: 'alert',
      alert: 'arrived',
      createdAt: at(5),
      status: 'delivered',
      attempts: 1,
      responseCode: 200,
      problem: null,
    },
    {
      id: id(5),
      service: 'teams',
      kind: 'alert',
      alert: 'arrived',
      createdAt: at(5),
      status: 'delivered',
      attempts: 1,
      responseCode: 202,
      problem: null,
    },
    {
      id: id(6),
      service: 'google_chat',
      kind: 'test',
      alert: null,
      createdAt: at(60),
      status: 'delivered',
      attempts: 1,
      responseCode: 200,
      problem: null,
    },
  ],
};

/** Slack's channel was archived (410); Teams' flow is failing (500, retrying). */
const FAILING: ChatAlertsState = {
  ...CONNECTED,
  connections: CONNECTED.connections.map((c) =>
    c.service === 'slack' ? { ...c, needsReconnect: true } : c,
  ),
  deliveries: [
    {
      id: id(7),
      service: 'slack',
      kind: 'alert',
      alert: 'stopped',
      createdAt: at(2),
      status: 'failed',
      attempts: 1,
      responseCode: 410,
      problem: 'gone',
    },
    {
      id: id(8),
      service: 'teams',
      kind: 'alert',
      alert: 'stopped',
      createdAt: at(2),
      status: 'retrying',
      attempts: 3,
      responseCode: 500,
      problem: 'status',
    },
    ...CONNECTED.deliveries,
  ],
};

async function showState(page: Page, state: ChatAlertsState) {
  await page.route('**/api/staff/chat-alerts', (route) =>
    route.request().method() === 'GET' ? route.fulfill({ json: state }) : route.fallback(),
  );
}

/** A new site's owner on Setup, Integrations, in `language`: its chat section. */
async function openChat(
  page: Page,
  language: Language,
  label: string,
  at = '/app/setup#integrations',
) {
  await useLanguage(page, 'en');
  await signUpSiteByRequest(page, label);
  await useLanguage(page, language);
  await page.goto(at);
  const chat = page
    .locator('#integrations')
    .locator('section[aria-labelledby="chat-alerts-title"]');
  await expect(chat.getByRole('heading', { name: CATALOG[language]['chat.title'] })).toBeVisible();
  return chat;
}

/** Saves the chat section for review, focus off it. */
function shooter(page: Page, chat: Locator, project: string, language: Language) {
  mkdirSync(SHOTS, { recursive: true });
  return async (name: string) => {
    await page.evaluate(() => {
      if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    });
    await chat.scrollIntoViewIfNeeded();
    await chat.screenshot({
      path: new URL(`${project}-chat-${name}-${language}.png`, SHOTS).pathname,
    });
  };
}

// Three tests a language, each from its own new site, so each loads the long
// Setup page at most twice and scans it at most twice: one test of all of it
// ran close to the time limit on an iPhone (decision 0129).
for (const language of ['en', 'es'] as const satisfies readonly Language[]) {
  test(`an owner sets up host alerts in chat: nothing connected, refused addresses, Connect Slack (${language})`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const chat = await openChat(page, language, `chat-${language}-${info.project.name}`);
    // Nothing connected: each service, with its way in.
    await expect(chat.getByRole('button', { name: m['chat.connectSlack'] })).toBeVisible();
    await expect(chat.getByLabel(m['chat.address.teams'])).toBeVisible();
    await expect(chat.getByLabel(m['chat.address.google_chat'])).toBeVisible();
    await expect(chat.getByText(m['chat.notConnected'], { exact: true })).toHaveCount(3);
    await screenIsSound(page);
    const shoot = shooter(page, chat, info.project.name, language);
    await shoot('none');

    // Refused before any lookup, each with where to copy the right address from.
    const teams = chat.getByLabel(m['chat.address.teams']);
    const teamsForm = chat
      .locator('form')
      .filter({ has: page.getByLabel(m['chat.address.teams']) });
    await teams.fill('https://contoso.webhook.office.com/webhookb2/abc/IncomingWebhook/def');
    await teamsForm.getByRole('button', { name: m['chat.connect'] }).click();
    await expect(chat.getByRole('alert')).toHaveText(m['chat.refused.retired_teams_connector']);
    await teams.fill('https://example.com/workflows/abc');
    await teamsForm.getByRole('button', { name: m['chat.connect'] }).click();
    await expect(chat.getByRole('alert')).toHaveText(m['chat.refused.wrong_host.teams']);
    const google = chat.getByLabel(m['chat.address.google_chat']);
    await google.fill('http://chat.googleapis.com/v1/spaces/AAAA/messages');
    await chat
      .locator('form')
      .filter({ has: page.getByLabel(m['chat.address.google_chat']) })
      .getByRole('button', { name: m['chat.connect'] })
      .click();
    await expect(chat.getByRole('alert')).toHaveText(m['integrations.refused.not_https']);
    await screenIsSound(page);

    // "Connect Slack" goes to Slack's own screen, which is answered here.
    let slack: URL | null = null;
    await page.route('https://slack.com/**', (route) => {
      slack = new URL(route.request().url());
      return route.fulfill({ contentType: 'text/html', body: '<title>Slack</title>' });
    });
    await chat.getByRole('button', { name: m['chat.connectSlack'] }).click();
    await page.waitForURL(/slack\.com\/oauth\/v2\/authorize/);
    const asked = slack as URL | null;
    expect(asked?.searchParams.get('scope')).toBe('incoming-webhook');
    expect(asked?.searchParams.get('client_id')).toBe('e2e-slack-client-not-real');
    expect(asked?.searchParams.get('state')).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(asked?.searchParams.get('redirect_uri')).toMatch(
      /\/api\/staff\/chat-alerts\/slack\/callback$/,
    );
  });

  test(`an owner sets up host alerts in chat: back from Slack, then connected (${language})`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    // Opened straight on the address Slack sends back to after Cancel.
    const chat = await openChat(
      page,
      language,
      `chat-back-${language}-${info.project.name}`,
      '/app/setup?chat=slack_cancelled#integrations',
    );
    const shoot = shooter(page, chat, info.project.name, language);

    // Back from Slack after Cancel: a plain message, and the address is tidied.
    await expect(chat.getByRole('status')).toHaveText(m['chat.return.slack_cancelled']);
    await expect(page).not.toHaveURL(/chat=/);

    // Connected (made-up answers from here on).
    await showState(page, CONNECTED);
    await page.reload();
    await expect(
      chat.getByText(
        m['chat.connectedSlack']
          .replace('{channel}', '#front-gate')
          .replace('{workspace}', 'North Foods'),
      ),
    ).toBeVisible();
    await expect(
      chat.getByText(m['chat.connectedTo'].replace('{place}', 'prod-07.westus.logic.azure.com')),
    ).toBeVisible();
    await expect(chat.getByRole('button', { name: m['chat.test'] })).toHaveCount(3);
    await expect(chat.getByRole('heading', { name: m['chat.deliveries'] })).toBeVisible();
    // Never the address's path or token: there is none to show.
    expect(await chat.textContent()).not.toMatch(/workflows|services\/|sig=/);
    await screenIsSound(page);
    await shoot('connected');
  });

  test(`an owner sets up host alerts in chat: a channel gone (${language})`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    await showState(page, FAILING);
    const chat = await openChat(page, language, `chat-gone-${language}-${info.project.name}`);
    const shoot = shooter(page, chat, info.project.name, language);
    // A channel gone: say so, and offer to connect again.
    await expect(chat.getByText(m['chat.needsReconnect'])).toBeVisible();
    await expect(chat.getByText(m['chat.problem.gone'])).toBeVisible();
    await expect(chat.getByRole('button', { name: m['chat.connectSlack'] })).toBeVisible();
    await screenIsSound(page);
    await shoot('failing');
  });
}
