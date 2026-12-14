// A signed webhook for sign-ins and sign-outs (decision 0069): one address per
// site, set by owners and admins in Setup, Integrations.
import { z } from 'zod';

export const WEBHOOK_EVENTS = ['visit.signed_in', 'visit.signed_out'] as const;
export const WebhookEvent = z.enum(WEBHOOK_EVENTS);
export type WebhookEvent = z.infer<typeof WebhookEvent>;

/** The header that carries the signature: `t=<unix seconds>,v1=<hex HMAC-SHA256>`. */
export const WEBHOOK_SIGNATURE_HEADER = 'Entrisa-Signature';

/**
 * How a delivery stands. 'not_sent': the address was removed or replaced
 * before it went, so it never will.
 */
export const WebhookDeliveryStatus = z.enum([
  'pending',
  'retrying',
  'delivered',
  'failed',
  'not_sent',
]);
export type WebhookDeliveryStatus = z.infer<typeof WebhookDeliveryStatus>;

/** Why the last attempt failed, in our words. Never the receiver's reply. */
export const WebhookProblem = z.enum(['status', 'timeout', 'connection', 'address_refused']);
export type WebhookProblem = z.infer<typeof WebhookProblem>;

export const WebhookDelivery = z.object({
  id: z.uuid(),
  event: WebhookEvent,
  createdAt: z.iso.datetime(),
  status: WebhookDeliveryStatus,
  attempts: z.number().int().min(0),
  /** The receiver's HTTP status, when it answered. */
  responseCode: z.number().int().nullable(),
  problem: WebhookProblem.nullable(),
});
export type WebhookDelivery = z.infer<typeof WebhookDelivery>;

export const WebhookState = z.object({
  endpoint: z.object({ url: z.string(), createdAt: z.iso.datetime() }).nullable(),
  /** The last 20, newest first. */
  deliveries: z.array(WebhookDelivery).max(20),
});
export type WebhookState = z.infer<typeof WebhookState>;

export const WebhookSave = z.strictObject({ url: z.string().trim().min(1).max(2000) });
export type WebhookSave = z.input<typeof WebhookSave>;

/** Why an address was not saved. */
export const WebhookRefusal = z.enum([
  'not_an_address',
  'not_https',
  'has_credentials',
  'private_address',
  'unknown_host',
]);
export type WebhookRefusal = z.infer<typeof WebhookRefusal>;

/** Saving an address: the new secret, shown this once, or why it was refused. */
export const WebhookSaved = z.discriminatedUnion('saved', [
  z.object({ saved: z.literal(true), secret: z.string(), state: WebhookState }),
  z.object({ saved: z.literal(false), reason: WebhookRefusal }),
]);
export type WebhookSaved = z.infer<typeof WebhookSaved>;
