// What chat host alerts need from the server (decision 0113). Off unless
// CHAT_ALERTS_KEY is set; Slack's one-click connect also needs its app's id
// and secret.
import type { Resolver } from '../webhooks/address.ts';
import type { EgressSettings } from '../webhooks/sender.ts';

/** What Slack's oauth.v2.access gave back for an incoming webhook. */
export interface SlackGrant {
  url: string;
  channel: string | null;
  workspace: string | null;
}

/**
 * Trades the code Slack sent back for the channel's webhook. The real one
 * calls slack.com (slack.ts); tests pass their own, so no test reaches Slack.
 */
export type SlackExchange = (code: string, redirectUri: string) => Promise<SlackGrant | null>;

export interface SlackSettings {
  clientId: string;
  exchange: SlackExchange;
}

export interface ChatSettings extends EgressSettings {
  /** CHAT_ALERTS_KEY: encrypts each saved chat address at rest. */
  key: Buffer;
  resolve: Resolver;
  /** Null: Slack's connect button is not offered (SLACK_CLIENT_ID or SLACK_CLIENT_SECRET unset). */
  slack: SlackSettings | null;
}

/** CHAT_ALERTS_KEY: 32 bytes, base64 (the same rules as WEBHOOK_SECRET_KEY). */
export function parseChatKey(value: string): Buffer {
  const key = Buffer.from(value, 'base64');
  if (key.length !== 32) throw new Error('CHAT_ALERTS_KEY must be 32 bytes, base64-encoded');
  return key;
}
