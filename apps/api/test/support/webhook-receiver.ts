// A webhook receiver on this machine, over real TLS, for the webhook tests
// (decision 0077). Nothing leaves the machine: the sender is pointed at it
// through a stubbed resolver. Its certificate is made for the run by openssl
// and thrown away; no key is ever committed.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer, type Server } from 'node:https';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Resolver } from '../../src/webhooks/address.ts';
import type { WebhookSettings } from '../../src/webhooks/sender.ts';

export const RECEIVER_HOST = 'receiver.entrisa-test.example';

export interface Received {
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body: string;
}

export interface Receiver {
  url: (path?: string) => string;
  port: number;
  received: Received[];
  /** What the next requests are answered with: status and, for a redirect, where to. */
  answer: (status: number, location?: string) => void;
  /** The next request is held this long before answering. */
  stall: (ms: number) => void;
  ca: string;
  close: () => Promise<void>;
}

function testCertificate(names: readonly string[]): { key: string; cert: string } {
  const dir = mkdtempSync(join(tmpdir(), 'entrisa-webhook-'));
  try {
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'ec',
        '-pkeyopt',
        'ec_paramgen_curve:prime256v1',
        '-nodes',
        '-days',
        '1',
        '-subj',
        `/CN=${RECEIVER_HOST}`,
        '-addext',
        `subjectAltName=${[RECEIVER_HOST, ...names].map((n) => `DNS:${n}`).join(',')}`,
        '-keyout',
        join(dir, 'key.pem'),
        '-out',
        join(dir, 'cert.pem'),
      ],
      { stdio: 'ignore' },
    );
    return {
      key: readFileSync(join(dir, 'key.pem'), 'utf8'),
      cert: readFileSync(join(dir, 'cert.pem'), 'utf8'),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * `names`: more host names the certificate is good for, so a test can point a
 * service's own name (hooks.slack.com, say) at this receiver through its
 * stubbed resolver. Nothing reaches the real service.
 */
export async function startReceiver(names: readonly string[] = []): Promise<Receiver> {
  const { key, cert } = testCertificate(names);
  const received: Received[] = [];
  let status = 200;
  let location: string | undefined;
  let stallMs = 0;
  const server: Server = createServer({ key, cert }, (req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      received.push({
        path: req.url ?? '',
        headers: req.headers,
        body: Buffer.concat(chunks).toString('utf8'),
      });
      const reply = () => {
        res.writeHead(status, location ? { location } : {});
        // A reply the sender must never read or keep.
        res.end('{"echo":"receiver body, never stored"}');
      };
      const wait = stallMs;
      stallMs = 0;
      if (wait) setTimeout(reply, wait);
      else reply();
    });
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const port = (server.address() as AddressInfo).port;
  return {
    url: (path = '/hooks/entrisa') => `https://${RECEIVER_HOST}:${port}${path}`,
    port,
    received,
    answer: (s, l) => {
      status = s;
      location = l;
    },
    stall: (ms) => {
      stallMs = ms;
    },
    ca: cert,
    close: () =>
      new Promise<void>((done) => {
        server.closeAllConnections();
        server.close(() => {
          done();
        });
      }),
  };
}

/** DNS for the tests: the receiver's name points at this machine; anything else is unknown. */
export const receiverResolver =
  (addresses: Record<string, string[]> = {}): Resolver =>
  (hostname) => {
    const found = addresses[hostname] ?? (hostname === RECEIVER_HOST ? ['127.0.0.1'] : undefined);
    if (!found) return Promise.reject(new Error(`ENOTFOUND ${hostname}`));
    return Promise.resolve(
      found.map((address) => ({ address, family: address.includes(':') ? 6 : 4 })),
    );
  };

/** Settings that reach the receiver: 127.0.0.1 allowed, its certificate trusted. For tests. */
export const receiverSettings = (receiver: Receiver, key: Buffer): WebhookSettings => ({
  key,
  resolve: receiverResolver(),
  unsafeForTests: { allowAddress: (a) => a === '127.0.0.1', ca: receiver.ca },
});
