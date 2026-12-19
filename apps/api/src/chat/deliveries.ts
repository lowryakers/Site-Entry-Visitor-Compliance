// Chat host alerts' connections, deliveries, and the job that sends them
// (decision 0113), modeled on the webhook's (decision 0077): an outbox
// claimed across sites through one SECURITY DEFINER function, each delivery
// read and finished as its own site, no transaction open while a request is
// out, the same retry spacing and the same give-up point.
import { randomUUID } from 'node:crypto';
import type {
  ChatAlertsState,
  ChatConnectResult,
  ChatDelivery,
  ChatService,
  Language,
} from '@app/shared';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { MAX_ATTEMPTS } from '../webhooks/deliveries.ts';
import { sendWebhook, type SendResult } from '../webhooks/sender.ts';
import { decryptChatUrl, encryptChatUrl } from './crypto.ts';
import { alertMessage, messageBody, type ChatMessage } from './message.ts';
import { checkChatUrl, hostOf } from './services.ts';
import type { ChatSettings } from './settings.ts';

export { MAX_ATTEMPTS };
/** Deliveries sent at once by one run of the job. */
const BATCH = 10;

interface Actor {
  orgId: string;
  userId: string;
}

const PROBLEMS = ['status', 'timeout', 'connection', 'address_refused', 'gone'] as const;

const statusOf = (r: {
  attempts: number;
  delivered_at: Date | null;
  failed_at: Date | null;
  last_error: string | null;
}): ChatDelivery['status'] => {
  if (r.delivered_at) return 'delivered';
  if (r.failed_at) return r.last_error === 'removed' ? 'not_sent' : 'failed';
  return r.attempts === 0 ? 'pending' : 'retrying';
};

export async function chatState(tx: TenantTx, slackAvailable: boolean): Promise<ChatAlertsState> {
  const connections = await tx
    .selectFrom('chat_connections')
    .where('disabled_at', 'is', null)
    .select([
      'id',
      'service',
      'url_host',
      'channel',
      'workspace',
      'created_at',
      'needs_reconnect_at',
    ])
    .orderBy('created_at')
    .execute();
  const rows = await tx
    .selectFrom('chat_deliveries as d')
    .innerJoin('chat_connections as c', 'c.id', 'd.connection_id')
    .leftJoin('outbound_emails as e', 'e.id', 'd.email_id')
    .select([
      'd.id',
      'c.service',
      'd.kind',
      'e.template',
      'd.created_at',
      'd.attempts',
      'd.delivered_at',
      'd.failed_at',
      'd.response_code',
      'd.last_error',
    ])
    .orderBy('d.created_at', 'desc')
    .orderBy('d.id')
    .limit(20)
    .execute();
  return {
    connections: connections.map((c) => ({
      id: c.id,
      service: c.service as ChatService,
      host: c.url_host,
      channel: c.channel,
      workspace: c.workspace,
      createdAt: c.created_at.toISOString(),
      needsReconnect: c.needs_reconnect_at !== null,
    })),
    slackAvailable,
    deliveries: rows.map((r) => ({
      id: r.id,
      service: r.service as ChatService,
      kind: r.kind === 'test' ? 'test' : 'alert',
      alert: r.kind === 'test' ? null : r.template === 'visitor_stopped' ? 'stopped' : 'arrived',
      createdAt: r.created_at.toISOString(),
      status: statusOf(r),
      attempts: r.attempts,
      responseCode: r.response_code,
      problem: PROBLEMS.find((p) => p === r.last_error) ?? null,
    })),
  };
}

async function audit(
  tx: TenantTx,
  actor: Actor,
  action: string,
  connectionId: string,
  data: { service: ChatService; host: string },
) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action,
      subject_type: 'chat_connection',
      subject_id: connectionId,
      // The service and the address's host: never its path, query or token.
      data: JSON.stringify(data),
    })
    .execute();
}

/** Deliveries still waiting for a connection that will not take them: never sent. */
async function stopWaiting(tx: TenantTx, connectionId: string): Promise<void> {
  await tx
    .updateTable('chat_deliveries')
    .set({ failed_at: new Date(), last_error: 'removed', response_code: null })
    .where('connection_id', '=', connectionId)
    .where('delivered_at', 'is', null)
    .where('failed_at', 'is', null)
    .execute();
}

/** Turns off the site's connection to this service, if it has one. */
async function disableCurrent(
  tx: TenantTx,
  actor: Actor,
  service: ChatService,
  action: string,
): Promise<boolean> {
  const old = await tx
    .updateTable('chat_connections')
    .set({ disabled_at: new Date() })
    .where('service', '=', service)
    .where('disabled_at', 'is', null)
    .returning(['id', 'url_host'])
    .executeTakeFirst();
  if (!old) return false;
  await stopWaiting(tx, old.id);
  await audit(tx, actor, action, old.id, { service, host: old.url_host });
  return true;
}

/**
 * Saves a checked address as the site's connection to its service,
 * replacing any earlier one. The address is stored encrypted, bound to this
 * site and connection; only its host is kept in the clear.
 */
export async function storeConnection(
  tx: TenantTx,
  settings: Pick<ChatSettings, 'key'>,
  actor: Actor,
  c: { service: ChatService; url: string; channel?: string | null; workspace?: string | null },
): Promise<void> {
  const replaced = await disableCurrent(tx, actor, c.service, 'chat.replaced');
  const id = randomUUID();
  const host = hostOf(c.url);
  await tx
    .insertInto('chat_connections')
    .values({
      id,
      org_id: actor.orgId,
      service: c.service,
      url_ciphertext: encryptChatUrl(settings.key, c.url, { orgId: actor.orgId, connectionId: id }),
      url_host: host,
      channel: c.channel ?? null,
      workspace: c.workspace ?? null,
      created_by: actor.userId,
    })
    .execute();
  await audit(tx, actor, replaced ? 'chat.connected_again' : 'chat.connected', id, {
    service: c.service,
    host,
  });
}

/** Teams or Google Chat, by pasted address. Checked first, outside any transaction (it asks DNS). */
export async function connectPasted(
  db: Database,
  settings: ChatSettings,
  actor: Actor,
  service: 'teams' | 'google_chat',
  raw: string,
): Promise<ChatConnectResult> {
  const checked = await checkChatUrl(service, raw, settings);
  if (!checked.ok) return { saved: false, reason: checked.reason };
  const state = await withTenant(db, actor.orgId, async (tx) => {
    await storeConnection(tx, settings, actor, { service, url: checked.url });
    return chatState(tx, settings.slack !== null);
  });
  return { saved: true, state };
}

export async function disconnect(
  tx: TenantTx,
  settings: ChatSettings,
  actor: Actor,
  service: ChatService,
): Promise<ChatAlertsState> {
  await disableCurrent(tx, actor, service, 'chat.disconnected');
  return chatState(tx, settings.slack !== null);
}

/** Queues a test message to the site's connection to this service. False if there is none. */
export async function queueTest(
  tx: TenantTx,
  actor: Actor,
  service: ChatService,
  language: Language,
): Promise<boolean> {
  const c = await tx
    .selectFrom('chat_connections')
    .select(['id', 'url_host'])
    .where('service', '=', service)
    .where('disabled_at', 'is', null)
    .executeTakeFirst();
  if (!c) return false;
  await tx
    .insertInto('chat_deliveries')
    .values({ org_id: actor.orgId, connection_id: c.id, kind: 'test', language })
    .execute();
  await audit(tx, actor, 'chat.test_sent', c.id, { service, host: c.url_host });
  return true;
}

/**
 * Called by queueHostAlert, in its transaction, right after it stored a host
 * alert email: one delivery per working connection, pointing at that email.
 */
export async function queueChatAlerts(tx: TenantTx, orgId: string, emailId: string): Promise<void> {
  await tx
    .insertInto('chat_deliveries')
    .columns(['org_id', 'connection_id', 'kind', 'email_id'])
    .expression((eb) =>
      eb
        .selectFrom('chat_connections')
        .select([
          'org_id',
          'id',
          sql<string>`'alert'`.as('kind'),
          sql<string>`${emailId}::uuid`.as('email_id'),
        ])
        .where('org_id', '=', orgId)
        .where('disabled_at', 'is', null)
        .where('needs_reconnect_at', 'is', null),
    )
    .execute();
}

type Prepared =
  | { send: false }
  | { send: true; url: string; body: string; service: ChatService; connectionId: string };

/** Reads one claimed delivery as its site and builds what to send. */
async function prepare(tx: TenantTx, key: Buffer, orgId: string, id: string): Promise<Prepared> {
  const row = await tx
    .selectFrom('chat_deliveries as d')
    .innerJoin('chat_connections as c', 'c.id', 'd.connection_id')
    .innerJoin('organizations as o', 'o.id', 'd.org_id')
    .leftJoin('outbound_emails as e', 'e.id', 'd.email_id')
    .where('d.id', '=', id)
    .select([
      'd.kind',
      'd.language as test_language',
      'c.id as connection_id',
      'c.service',
      'c.url_ciphertext',
      'c.disabled_at',
      'c.needs_reconnect_at',
      'o.is_demo',
      'o.name as organization_name',
      'e.template',
      'e.language as email_language',
      'e.data',
    ])
    .executeTakeFirst();
  // The demo never sends (decision 0049); a removed or dead connection is not sent to.
  if (!row || row.is_demo || row.disabled_at || row.needs_reconnect_at) return { send: false };
  const message: ChatMessage | null =
    row.kind === 'test'
      ? {
          kind: 'test',
          language: row.test_language === 'es' ? 'es' : 'en',
          organizationName: row.organization_name,
        }
      : row.template && row.email_language
        ? alertMessage(row.template, row.email_language === 'es' ? 'es' : 'en', row.data)
        : null;
  if (!message) return { send: false };
  const service = row.service as ChatService;
  return {
    send: true,
    service,
    connectionId: row.connection_id,
    url: decryptChatUrl(key, row.url_ciphertext, { orgId, connectionId: row.connection_id }),
    body: messageBody(service, message),
  };
}

/** The service says this address does not exist any more: a deleted channel, space or flow. */
const isGone = (r: SendResult) =>
  !r.ok && r.problem === 'status' && (r.status === 404 || r.status === 410);

async function finish(
  tx: TenantTx,
  id: string,
  result: SendResult | 'removed',
  lastAttempt: boolean,
): Promise<boolean> {
  const now = new Date();
  const gone = result !== 'removed' && isGone(result);
  const updated = await tx
    .updateTable('chat_deliveries')
    .set(
      result === 'removed'
        ? { failed_at: now, last_error: 'removed', response_code: null }
        : result.ok
          ? { delivered_at: now, response_code: result.status, last_error: null }
          : gone
            ? { failed_at: now, last_error: 'gone', response_code: result.status }
            : {
                response_code: result.status,
                last_error: result.problem,
                ...(lastAttempt ? { failed_at: now } : {}),
              },
    )
    .where('id', '=', id)
    .where('delivered_at', 'is', null)
    .where('failed_at', 'is', null)
    .executeTakeFirst();
  return gone && updated.numUpdatedRows > 0n;
}

/** Stops sending to a connection the service says is gone, until the site connects again. */
async function markNeedsReconnect(tx: TenantTx, connectionId: string): Promise<void> {
  const c = await tx
    .updateTable('chat_connections')
    .set({ needs_reconnect_at: new Date() })
    .where('id', '=', connectionId)
    .where('needs_reconnect_at', 'is', null)
    .returning(['org_id', 'service', 'url_host'])
    .executeTakeFirst();
  if (!c) return;
  await stopWaiting(tx, connectionId);
  await tx
    .insertInto('audit_log')
    .values({
      org_id: c.org_id,
      actor_type: 'system',
      action: 'chat.needs_reconnect',
      subject_type: 'chat_connection',
      subject_id: connectionId,
      data: JSON.stringify({ service: c.service, host: c.url_host }),
    })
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
export async function dispatchDueChat(
  db: Database,
  settings: ChatSettings,
  log: Log,
): Promise<number> {
  const claimed = (
    await sql<{ id: string; org_id: string; attempts: number }>`
      SELECT id, org_id, attempts FROM app.claim_chat_deliveries(${BATCH}, ${MAX_ATTEMPTS})`.execute(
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
        const result = await sendWebhook(settings, prepared.url, prepared.body, {});
        const last = c.attempts >= MAX_ATTEMPTS;
        await withTenant(db, c.org_id, async (tx) => {
          if (await finish(tx, c.id, result, last))
            await markNeedsReconnect(tx, prepared.connectionId);
        });
        if (!result.ok)
          log.warn(
            {
              deliveryId: c.id,
              host: hostOf(prepared.url),
              problem: isGone(result) ? 'gone' : result.problem,
              status: result.status,
              attempt: c.attempts,
              givenUp: last || isGone(result),
            },
            'chat delivery failed',
          );
      } catch (err) {
        // Never the address, its token or the message: the id says which.
        log.error(
          { deliveryId: c.id, error: err instanceof Error ? err.name : 'unknown' },
          'chat delivery could not be prepared',
        );
      }
    }),
  );
  return claimed.length;
}
