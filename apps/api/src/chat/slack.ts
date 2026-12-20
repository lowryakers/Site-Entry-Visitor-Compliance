// Slack, in one click (decision 0113). "Connect Slack" sends the owner or
// admin to Slack's own screen (scope incoming-webhook), where they pick a
// workspace and a channel and click Allow. Slack sends them back to
// GET /api/staff/chat-alerts/slack/callback with a code, traded here, server
// to server, for that channel's webhook address. Only the address (encrypted),
// the channel's and workspace's names are kept; the token Slack also returns
// is dropped unread.
//
// The round trip carries a random state: tied to the person who started it
// (and so to their site), used once, ten minutes long, and only its hash is
// stored. "Cancel" on Slack's side comes back as an error and changes nothing.
import { createHash, randomBytes } from 'node:crypto';
import type { SlackReturn } from '@app/shared';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { storeConnection } from './deliveries.ts';
import { checkChatUrl } from './services.ts';
import type { ChatSettings, SlackExchange, SlackGrant } from './settings.ts';

export const SLACK_CALLBACK_PATH = '/api/staff/chat-alerts/slack/callback';
const STATE_MINUTES = 10;

interface Actor {
  orgId: string;
  userId: string;
}

const hash = (state: string) => createHash('sha256').update(state, 'utf8').digest('hex');

export const slackRedirectUri = (publicUrl: string) => new URL(SLACK_CALLBACK_PATH, publicUrl).href;

/** Where "Connect Slack" sends the browser, with a new state for this person. */
export async function startSlack(
  tx: TenantTx,
  clientId: string,
  actor: Actor,
  publicUrl: string,
): Promise<string> {
  const state = randomBytes(32).toString('base64url');
  await tx
    .insertInto('chat_oauth_states')
    .values({
      org_id: actor.orgId,
      user_id: actor.userId,
      state_hash: hash(state),
      expires_at: new Date(Date.now() + STATE_MINUTES * 60_000),
    })
    .execute();
  const url = new URL('https://slack.com/oauth/v2/authorize');
  url.searchParams.set('client_id', clientId);
  url.searchParams.set('scope', 'incoming-webhook');
  url.searchParams.set('state', state);
  url.searchParams.set('redirect_uri', slackRedirectUri(publicUrl));
  return url.href;
}

/** Uses the state once: true if it was this person's, unused and in time. */
async function useState(tx: TenantTx, actor: Actor, state: string): Promise<boolean> {
  const used = await tx
    .updateTable('chat_oauth_states')
    .set({ used_at: new Date() })
    .where('state_hash', '=', hash(state))
    .where('user_id', '=', actor.userId)
    .where('used_at', 'is', null)
    .where('expires_at', '>', new Date())
    .returning('id')
    .executeTakeFirst();
  return used !== undefined;
}

/** What Slack sent back, worked through. Changes nothing unless every check passes. */
export async function finishSlack(
  db: Database,
  settings: ChatSettings,
  actor: Actor,
  query: { state?: string | undefined; code?: string | undefined; error?: string | undefined },
  publicUrl: string,
): Promise<SlackReturn> {
  const slack = settings.slack;
  if (!slack || !query.state) return 'slack_failed';
  const state = query.state;
  if (!(await withTenant(db, actor.orgId, (tx) => useState(tx, actor, state))))
    return 'slack_failed';
  // "Cancel" on Slack's screen: nothing to change.
  if (query.error) return 'slack_cancelled';
  if (!query.code) return 'slack_failed';
  let grant: SlackGrant | null;
  try {
    grant = await slack.exchange(query.code, slackRedirectUri(publicUrl));
  } catch {
    grant = null;
  }
  if (!grant) return 'slack_failed';
  // Only a Slack webhook address, through the same checks as a pasted one.
  const checked = await checkChatUrl('slack', grant.url, settings);
  if (!checked.ok) return 'slack_failed';
  const { channel, workspace } = grant;
  await withTenant(db, actor.orgId, (tx) =>
    storeConnection(tx, settings, actor, {
      service: 'slack',
      url: checked.url,
      channel,
      workspace,
    }),
  );
  return 'slack_connected';
}

/** A name Slack gave, fit to show: one line, at most 200 characters, or null. */
const label = (v: unknown): string | null => {
  if (typeof v !== 'string') return null;
  const s = v
    .replace(/\p{Cc}+/gu, ' ')
    .trim()
    .slice(0, 200);
  return s || null;
};

/**
 * The real exchange: oauth.v2.access over plain HTTPS, the app's id and
 * secret in Basic auth. Ten seconds. Nothing from the answer is logged.
 */
export function slackExchange(clientId: string, clientSecret: string): SlackExchange {
  return async (code, redirectUri) => {
    const res = await fetch('https://slack.com/api/oauth.v2.access', {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(10_000),
      headers: {
        authorization: `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`,
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: new URLSearchParams({ code, redirect_uri: redirectUri }).toString(),
    });
    if (!res.ok) return null;
    const body = (await res.json()) as {
      ok?: unknown;
      incoming_webhook?: { url?: unknown; channel?: unknown };
      team?: { name?: unknown };
    };
    if (body.ok !== true || typeof body.incoming_webhook?.url !== 'string') return null;
    return {
      url: body.incoming_webhook.url,
      channel: label(body.incoming_webhook.channel),
      workspace: label(body.team?.name),
    };
  };
}
