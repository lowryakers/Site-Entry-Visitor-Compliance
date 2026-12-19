// Chat host alerts (decision 0113): each host alert email repeated in a
// Slack channel (connected in one click), a Microsoft Teams channel or a
// Google Chat space (a pasted webhook address). Owners and admins with every
// location, in Setup, Integrations.
import { z } from 'zod';

export const CHAT_SERVICES = ['slack', 'teams', 'google_chat'] as const;
export const ChatService = z.enum(CHAT_SERVICES);
export type ChatService = z.infer<typeof ChatService>;

/** The two services connected by pasting an address. */
export const PastedChatService = z.enum(['teams', 'google_chat']);
export type PastedChatService = z.infer<typeof PastedChatService>;

/**
 * How a delivery stands. 'not_sent': the connection was removed, replaced or
 * found gone before it went, so it never will.
 */
export const ChatDeliveryStatus = z.enum([
  'pending',
  'retrying',
  'delivered',
  'failed',
  'not_sent',
]);
export type ChatDeliveryStatus = z.infer<typeof ChatDeliveryStatus>;

/**
 * Why the last attempt failed, in our words. Never the service's reply.
 * 'gone': the service said the address no longer exists (404 or 410).
 */
export const ChatProblem = z.enum(['status', 'timeout', 'connection', 'address_refused', 'gone']);
export type ChatProblem = z.infer<typeof ChatProblem>;

export const ChatDelivery = z.object({
  id: z.uuid(),
  service: ChatService,
  kind: z.enum(['alert', 'test']),
  /** For an alert: whether the visitor arrived or was stopped. Null for a test. */
  alert: z.enum(['arrived', 'stopped']).nullable(),
  createdAt: z.iso.datetime(),
  status: ChatDeliveryStatus,
  attempts: z.number().int().min(0),
  responseCode: z.number().int().nullable(),
  problem: ChatProblem.nullable(),
});
export type ChatDelivery = z.infer<typeof ChatDelivery>;

export const ChatConnection = z.object({
  id: z.uuid(),
  service: ChatService,
  /** The address's host, never its path or query. */
  host: z.string(),
  /** Slack: the channel, as Slack named it ('#visitors'). */
  channel: z.string().nullable(),
  /** Slack: the workspace's name. */
  workspace: z.string().nullable(),
  createdAt: z.iso.datetime(),
  /** The service said the address is gone: connect again. */
  needsReconnect: z.boolean(),
});
export type ChatConnection = z.infer<typeof ChatConnection>;

export const ChatAlertsState = z.object({
  connections: z.array(ChatConnection).max(3),
  /** Slack's one-click connect is offered here (its app's id and secret are set). */
  slackAvailable: z.boolean(),
  /** The last 20, newest first. */
  deliveries: z.array(ChatDelivery).max(20),
});
export type ChatAlertsState = z.infer<typeof ChatAlertsState>;

export const ChatConnectPasted = z.strictObject({
  service: PastedChatService,
  url: z.string().trim().min(1).max(2000),
});
export type ChatConnectPasted = z.input<typeof ChatConnectPasted>;

/** Why a pasted address was not saved. */
export const ChatRefusal = z.enum([
  'not_an_address',
  'not_https',
  'has_credentials',
  'private_address',
  'unknown_host',
  /** Not where this service's webhook addresses live. */
  'wrong_host',
  /** A Teams address from the retired Office 365 connectors. */
  'retired_teams_connector',
]);
export type ChatRefusal = z.infer<typeof ChatRefusal>;

export const ChatConnectResult = z.discriminatedUnion('saved', [
  z.object({ saved: z.literal(true), state: ChatAlertsState }),
  z.object({ saved: z.literal(false), reason: ChatRefusal }),
]);
export type ChatConnectResult = z.infer<typeof ChatConnectResult>;

export const ChatServiceParam = z.strictObject({ service: ChatService });

/** A test message, in the language Setup is shown in. */
export const ChatTestRequest = z.strictObject({ language: z.enum(['en', 'es']) });
export type ChatTestRequest = z.input<typeof ChatTestRequest>;

/** Where "Connect Slack" sends the browser. */
export const SlackStart = z.object({ url: z.url() });
export type SlackStart = z.infer<typeof SlackStart>;

/** What Setup is told after the Slack round trip (in its address, ?chat=...). */
export const SLACK_RETURNS = ['slack_connected', 'slack_cancelled', 'slack_failed'] as const;
export type SlackReturn = (typeof SLACK_RETURNS)[number];
