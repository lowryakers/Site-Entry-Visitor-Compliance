// Sends one webhook delivery (decision 0077). Outside any transaction.
//
// - https, to addresses checked here, now: the name is resolved, every
//   address it gives must be public, and the connection goes to exactly those
//   addresses (the lookup hands them to the socket; nothing resolves again).
// - No redirects: a 3xx is the answer, and counts as a failure.
// - 10 seconds for the whole exchange. The reply's body is never read: the
//   status is kept, and the socket is closed as soon as it arrives.
import { request } from 'node:https';
import { isIP, type LookupFunction } from 'node:net';
import { bareHost, isPublicAddress, resolveAll, type Resolver } from './address.ts';

export const DELIVERY_TIMEOUT_MS = 10_000;

export interface WebhookSettings {
  /** WEBHOOK_SECRET_KEY: encrypts each site's signing secret at rest. */
  key: Buffer;
  /** DNS. The system's, except in tests. */
  resolve: Resolver;
  /**
   * For tests, to reach a receiver on this machine: which addresses count as
   * allowed, and the test certificate to trust. Production never sets it (an
   * invariant checks that no file under src/ does).
   */
  unsafeForTests?: { allowAddress: (address: string) => boolean; ca: string };
}

/** What sending needs: DNS, and the tests' door. Chat alerts (decision 0113) send through here too. */
export type EgressSettings = Pick<WebhookSettings, 'resolve' | 'unsafeForTests'>;

/** Which addresses a check allows: public ones, except through the tests' door. */
export const allowedAddress = (settings: EgressSettings): ((address: string) => boolean) =>
  settings.unsafeForTests?.allowAddress ?? isPublicAddress;

export type SendResult =
  | { ok: true; status: number }
  | {
      ok: false;
      status: number | null;
      problem: 'status' | 'timeout' | 'connection' | 'address_refused';
    };

export async function sendWebhook(
  settings: EgressSettings,
  target: string,
  body: string,
  headers: Record<string, string>,
): Promise<SendResult> {
  const allowed = allowedAddress(settings);
  let url: URL;
  try {
    url = new URL(target);
  } catch {
    return { ok: false, status: null, problem: 'address_refused' };
  }
  if (url.protocol !== 'https:' || url.username || url.password)
    return { ok: false, status: null, problem: 'address_refused' };
  const host = bareHost(url);
  const literal = isIP(host);
  const addresses = literal
    ? [{ address: host, family: literal === 6 ? (6 as const) : (4 as const) }]
    : await resolveAll(host, settings.resolve);
  if (addresses === null || addresses.length === 0)
    return { ok: false, status: null, problem: 'connection' };
  if (!addresses.every((a) => allowed(a.address)))
    return { ok: false, status: null, problem: 'address_refused' };
  // The socket connects to these and nothing else: no second lookup to race.
  const pinned: LookupFunction = (_hostname, options, callback) => {
    const first = addresses[0];
    if (options.all) callback(null, addresses);
    else if (first) callback(null, first.address, first.family);
  };

  return new Promise<SendResult>((resolve) => {
    let settled = false;
    const settle = (result: SendResult) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      resolve(result);
    };
    const req = request(
      url,
      {
        method: 'POST',
        agent: false,
        lookup: pinned,
        timeout: DELIVERY_TIMEOUT_MS,
        ...(settings.unsafeForTests ? { ca: settings.unsafeForTests.ca } : {}),
        headers: {
          ...headers,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          'user-agent': 'Entrisa-Webhook/1',
        },
      },
      (res) => {
        const status = res.statusCode ?? 0;
        // The body is never read or kept: it is the receiver's, and could hold anything.
        res.destroy();
        req.destroy();
        settle(
          status >= 200 && status < 300
            ? { ok: true, status }
            : { ok: false, status: status || null, problem: 'status' },
        );
      },
    );
    const deadline = setTimeout(() => {
      req.destroy();
      settle({ ok: false, status: null, problem: 'timeout' });
    }, DELIVERY_TIMEOUT_MS);
    req.on('timeout', () => {
      req.destroy();
      settle({ ok: false, status: null, problem: 'timeout' });
    });
    req.on('error', () => {
      settle({ ok: false, status: null, problem: 'connection' });
    });
    req.end(body);
  });
}
