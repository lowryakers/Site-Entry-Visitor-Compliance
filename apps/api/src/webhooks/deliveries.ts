// The webhook's address, its deliveries, and the job that sends them
// (decision 0072).
import { randomUUID } from 'node:crypto';
import type { WebhookDelivery, WebhookEvent, WebhookSaved, WebhookState } from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { checkWebhookUrl } from './address.ts';
import { buildPayload } from './payload.ts';
import { sendWebhook, type SendResult, type WebhookSettings } from './sender.ts';
import { decryptSecret, encryptSecret, newWebhookSecret, signatureHeader } from './signing.ts';
import { WEBHOOK_SIGNATURE_HEADER } from '@app/shared';

/** Tries per delivery, then it is given up on: 1, 2, 4 ... minutes apart, at most 2 hours (about 6 hours in all). */
export const MAX_ATTEMPTS = 10;
/** Deliveries sent at once by one run of the job. */
const BATCH = 10;

interface Actor {
  orgId: string;
  userId: string;
}

/** The host, never the path: a path or query can itself be a secret (many services put a token there). */
const hostOf = (url: string) => {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
};

const statusOf = (r: {
  attempts: number;
  delivered_at: Date | null;
  failed_at: Date | null;
  last_error: string | null;
}): WebhookDelivery['status'] => {
  if (r.delivered_at) return 'delivered';
  if (r.failed_at) return r.last_error === 'removed' ? 'not_sent' : 'failed';
  return r.attempts === 0 ? 'pending' : 'retrying';
};

export async function webhookState(tx: TenantTx): Promise<WebhookState> {
  const endpoint = await tx
    .selectFrom('webhook_endpoints')
    .where('disabled_at', 'is', null)
    .select(['url', 'created_at'])
    .executeTakeFirst();
  const rows = await tx
    .selectFrom('webhook_deliveries')
    .select([
      'id',
      'event',
      'created_at',
      'attempts',
      'delivered_at',
      'failed_at',
      'response_code',
      'last_error',
    ])
    .orderBy('created_at', 'desc')
    .orderBy('id')
    .limit(20)
    .execute();
  return {
    endpoint: endpoint ? { url: endpoint.url, createdAt: endpoint.created_at.toISOString() } : null,
    deliveries: rows.map((r) => ({
      id: r.id,
      event: r.event as WebhookEvent,
      createdAt: r.created_at.toISOString(),
      status: statusOf(r),
      attempts: r.attempts,
      responseCode: r.response_code,
      problem:
        r.last_error === 'status' ||
        r.last_error === 'timeout' ||
        r.last_error === 'connection' ||
        r.last_error === 'address_refused'
          ? r.last_error
          : null,
    })),
  };
}

/** Turns off the site's address, if it has one. Deliveries still waiting for it are not sent. */
async function disableCurrent(tx: TenantTx, actor: Actor, action: string): Promise<boolean> {
  const old = await tx
    .updateTable('webhook_endpoints')
    .set({ disabled_at: new Date() })
    .where('disabled_at', 'is', null)
    .returning(['id', 'url'])
    .executeTakeFirst();
  if (!old) return false;
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'webhook',
      subject_id: old.id,
      data: JSON.stringify({ host: hostOf(old.url) }),
    })
    .execute();
  return true;
}

/**
 * Saves a new address with a new secret, replacing any earlier one: a new
 * secret is always a new endpoint (rotation). The address is checked first,
 * outside any transaction (it asks DNS). The secret is returned this once.
 */
export async function saveWebhook(
  db: Database,
  settings: WebhookSettings,
  actor: Actor,
  raw: string,
): Promise<WebhookSaved> {
  const checked = await checkWebhookUrl(
    raw,
    settings.resolve,
    settings.unsafeForTests?.allowAddress,
  );
  if (!checked.ok) return { saved: false, reason: checked.reason };
  const secret = newWebhookSecret();
  const id = randomUUID();
  const state = await withTenant(db, actor.orgId, async (tx) => {
    await disableCurrent(tx, actor, 'webhook.replaced');
    await tx
      .insertInto('webhook_endpoints')
      .values({
        id,
        org_id: actor.orgId,
        url: checked.url,
        secret_ciphertext: encryptSecret(settings.key, secret, {
          orgId: actor.orgId,
          endpointId: id,
        }),
        created_by: actor.userId,
      })
      .execute();
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'webhook.created',
        subject_type: 'webhook',
        subject_id: id,
        data: JSON.stringify({ host: hostOf(checked.url) }),
      })
      .execute();
    return webhookState(tx);
  });
  return { saved: true, secret, state };
}

export async function removeWebhook(tx: TenantTx, actor: Actor): Promise<WebhookState> {
  await disableCurrent(tx, actor, 'webhook.removed');
  return webhookState(tx);
}

type Prepared =
  { send: false } | { send: true; url: string; body: string; secret: string; event: WebhookEvent };

/** Reads one claimed delivery as its site and builds what to send. */
async function prepare(tx: TenantTx, key: Buffer, orgId: string, id: string): Promise<Prepared> {
  const row = await tx
    .selectFrom('webhook_deliveries as d')
    .innerJoin('webhook_endpoints as e', 'e.id', 'd.endpoint_id')
    .innerJoin('organizations as o', 'o.id', 'd.org_id')
    .where('d.id', '=', id)
    .select([
      'd.event',
      'd.visit_id',
      'e.id as endpoint_id',
      'e.url',
      'e.secret_ciphertext',
      'e.disabled_at',
      'o.is_demo',
    ])
    .executeTakeFirst();
  // The demo never sends (decision 0049); a removed address is not sent to.
  if (!row || row.disabled_at || row.is_demo) return { send: false };
  const event = row.event as WebhookEvent;
  const payload = await buildPayload(tx, event, row.visit_id);
  if (!payload) return { send: false };
  return {
    send: true,
    url: row.url,
    body: JSON.stringify(payload),
    secret: decryptSecret(key, row.secret_ciphertext, { orgId, endpointId: row.endpoint_id }),
    event,
  };
}

async function finish(
  tx: TenantTx,
  id: string,
  result: SendResult | 'removed',
  lastAttempt: boolean,
): Promise<void> {
  const now = new Date();
  await tx
    .updateTable('webhook_deliveries')
    .set(
      result === 'removed'
        ? { failed_at: now, last_error: 'removed', response_code: null }
        : result.ok
          ? { delivered_at: now, response_code: result.status, last_error: null }
          : {
              response_code: result.status,
              last_error: result.problem,
              ...(lastAttempt ? { failed_at: now } : {}),
            },
    )
    .where('id', '=', id)
    .where('delivered_at', 'is', null)
    .where('failed_at', 'is', null)
    .execute();
}

interface Log {
  warn: (obj: object, msg: string) => void;
  error: (obj: object, msg: string) => void;
}

/**
 * Sends what is due, at every site. Claims are row-locked (several instances
 * share the work), each delivery is read and finished as its own site, and no
 * transaction is open while a request is out. Returns how many were tried.
 */
export async function dispatchDueWebhooks(
  db: Database,
  settings: WebhookSettings,
  log: Log,
  now: () => Date = () => new Date(),
): Promise<number> {
  const claimed = (
    await sql<{ id: string; org_id: string; attempts: number }>`
      SELECT id, org_id, attempts FROM app.claim_webhook_deliveries(${BATCH}, ${MAX_ATTEMPTS})`.execute(
      db,
    )
  ).rows;
  await Promise.all(
    claimed.map(async (c) => {
      try {
        const prepared = await withTenant(db, c.org_id, (tx) =>
          prepare(tx, settings.key, c.org_id, c.id),
        );
        if (!prepared.send) {
          await withTenant(db, c.org_id, (tx) => finish(tx, c.id, 'removed', true));
          return;
        }
        const result = await sendWebhook(settings, prepared.url, prepared.body, {
          [WEBHOOK_SIGNATURE_HEADER]: signatureHeader(prepared.secret, prepared.body, now()),
          'Entrisa-Event': prepared.event,
          // The same on every retry, so a receiver can ignore one it already has.
          'Entrisa-Delivery': c.id,
        });
        const last = c.attempts >= MAX_ATTEMPTS;
        await withTenant(db, c.org_id, (tx) => finish(tx, c.id, result, last));
        if (!result.ok)
          log.warn(
            {
              deliveryId: c.id,
              host: hostOf(prepared.url),
              problem: result.problem,
              status: result.status,
              attempt: c.attempts,
              givenUp: last,
            },
            'webhook delivery failed',
          );
      } catch (err) {
        // Never the secret, the URL's path or the payload: the id says which.
        log.error(
          { deliveryId: c.id, error: err instanceof Error ? err.name : 'unknown' },
          'webhook delivery could not be prepared',
        );
      }
    }),
  );
  return claimed.length;
}
