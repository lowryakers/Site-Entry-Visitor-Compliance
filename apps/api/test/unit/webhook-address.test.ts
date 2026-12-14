// Where a webhook may go (decision 0072): public addresses only, checked when
// saved and again at every delivery. Nothing here leaves this machine: DNS is
// stubbed, and the only server is the local receiver.
import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { checkWebhookUrl, isPublicAddress } from '../../src/webhooks/address.ts';
import { sendWebhook, type WebhookSettings } from '../../src/webhooks/sender.ts';
import {
  RECEIVER_HOST,
  receiverResolver,
  receiverSettings,
  startReceiver,
  type Receiver,
} from '../support/webhook-receiver.ts';

let receiver: Receiver;
beforeAll(async () => {
  receiver = await startReceiver();
});
afterAll(async () => {
  await receiver.close();
});

const NOT_PUBLIC = [
  '127.0.0.1',
  '127.8.9.10',
  '10.1.2.3',
  '172.16.0.1',
  '172.31.255.255',
  '192.168.1.1',
  '169.254.169.254', // cloud metadata
  '169.254.170.2',
  '100.64.0.1', // shared address space
  '100.100.100.200', // a cloud's metadata, in it
  '0.0.0.0',
  '224.0.0.1',
  '255.255.255.255',
  '192.0.2.10',
  '198.18.0.1',
  '::',
  '::1',
  'fe80::1',
  'fc00::1',
  'fd00:ec2::254', // cloud metadata over IPv6
  'ff02::1',
  '::ffff:127.0.0.1', // IPv4-mapped loopback
  '::ffff:7f00:1', // the same, in hex
  '::ffff:a9fe:a9fe', // IPv4-mapped 169.254.169.254
  '::ffff:10.0.0.1',
  '::ffff:8.8.8.8', // mapped, even public: never what DNS gives for a real host
  '::127.0.0.1', // IPv4-compatible
  '64:ff9b::a9fe:a9fe', // NAT64 to metadata
  '2002:7f00:1::', // 6to4 wrapping loopback
  '2001:0:4136:e378:8000:63bf:3fff:fdd2', // Teredo
  '2001:db8::1',
  'fe80::1%eth0', // a zone id
  '::1%lo',
  'not an address',
  '',
];
const PUBLIC = [
  '8.8.8.8',
  '1.1.1.1',
  '93.184.215.14',
  '2606:4700:4700::1111',
  '2001:4860:4860::8888',
];

describe('isPublicAddress', () => {
  it.each(NOT_PUBLIC)('refuses %s', (a) => {
    expect(isPublicAddress(a)).toBe(false);
  });
  it.each(PUBLIC)('allows %s', (a) => {
    expect(isPublicAddress(a)).toBe(true);
  });
});

describe('saving an address', () => {
  const resolve = receiverResolver({
    'hooks.example.com': ['93.184.215.14'],
    'inside.example.com': ['10.0.0.8'],
    'mixed.example.com': ['93.184.215.14', '127.0.0.1'],
    'metadata.example.com': ['169.254.169.254'],
    'mapped.example.com': ['::ffff:127.0.0.1'],
  });
  const check = (url: string) => checkWebhookUrl(url, resolve);

  it('takes a public https address', async () => {
    expect(await check(' https://hooks.example.com/in?x=1 ')).toEqual({
      ok: true,
      url: 'https://hooks.example.com/in?x=1',
    });
    expect(await check('https://93.184.215.14/in')).toMatchObject({ ok: true });
  });

  it.each([
    ['not a url', 'not_an_address'],
    ['http://hooks.example.com/in', 'not_https'],
    ['ftp://hooks.example.com/in', 'not_https'],
    ['https://user:pass@hooks.example.com/in', 'has_credentials'],
    ['https://localhost/in', 'private_address'],
    ['https://printer.local/in', 'private_address'],
    ['https://metadata.google.internal/computeMetadata', 'private_address'],
    ['https://intranet/in', 'private_address'],
    ['https://127.0.0.1/in', 'private_address'],
    ['https://169.254.169.254/latest/meta-data', 'private_address'],
    ['https://[::1]/in', 'private_address'],
    ['https://[::ffff:127.0.0.1]/in', 'private_address'],
    ['https://[fd00:ec2::254]/in', 'private_address'],
    ['https://inside.example.com/in', 'private_address'],
    ['https://mixed.example.com/in', 'private_address'],
    ['https://metadata.example.com/in', 'private_address'],
    ['https://mapped.example.com/in', 'private_address'],
    ['https://nowhere.example.com/in', 'unknown_host'],
  ])('refuses %s (%s)', async (url, reason) => {
    expect(await check(url)).toEqual({ ok: false, reason });
  });
});

describe('a delivery', () => {
  const key = randomBytes(32);
  const send = (settings: WebhookSettings, url = receiver.url()) =>
    sendWebhook(settings, url, '{}', { 'Entrisa-Event': 'visit.signed_in' });

  it('reaches a receiver it is allowed to reach (the test path works)', async () => {
    const before = receiver.received.length;
    receiver.answer(204);
    expect(await send(receiverSettings(receiver, key))).toEqual({ ok: true, status: 204 });
    expect(receiver.received.length).toBe(before + 1);
    receiver.answer(200);
  });

  it('is refused when the name now points inside, though it pointed outside when saved (DNS rebinding)', async () => {
    let calls = 0;
    // The first answer is public, every later one is this machine.
    const rebinding: WebhookSettings = {
      key,
      resolve: (host) => {
        calls += 1;
        return receiverResolver({ [RECEIVER_HOST]: [calls === 1 ? '93.184.215.14' : '127.0.0.1'] })(
          host,
        );
      },
    };
    expect(await checkWebhookUrl(receiver.url(), rebinding.resolve)).toMatchObject({ ok: true });
    const before = receiver.received.length;
    expect(await send(rebinding)).toEqual({ ok: false, status: null, problem: 'address_refused' });
    expect(receiver.received.length).toBe(before);
  });

  it.each([['127.0.0.1'], ['::1'], ['::ffff:127.0.0.1'], ['169.254.169.254'], ['10.0.0.1']])(
    'is refused without connecting when DNS gives %s',
    async (address) => {
      const before = receiver.received.length;
      const settings: WebhookSettings = {
        key,
        resolve: receiverResolver({ [RECEIVER_HOST]: [address] }),
      };
      expect(await send(settings)).toEqual({ ok: false, status: null, problem: 'address_refused' });
      expect(receiver.received.length).toBe(before);
    },
  );

  it('is refused for an address literal inside, and for http', async () => {
    const settings: WebhookSettings = { key, resolve: receiverResolver() };
    expect(await send(settings, 'https://127.0.0.1:1/x')).toMatchObject({
      problem: 'address_refused',
    });
    expect(await send(settings, 'https://[::ffff:7f00:1]:1/x')).toMatchObject({
      problem: 'address_refused',
    });
    expect(
      await send(receiverSettings(receiver, key), receiver.url().replace('https:', 'http:')),
    ).toMatchObject({ problem: 'address_refused' });
  });

  it('does not follow a redirect, and keeps only the status', async () => {
    const before = receiver.received.length;
    receiver.answer(302, receiver.url('/elsewhere'));
    expect(await send(receiverSettings(receiver, key))).toEqual({
      ok: false,
      status: 302,
      problem: 'status',
    });
    receiver.answer(200);
    expect(receiver.received.slice(before).map((r) => r.path)).toEqual(['/hooks/entrisa']);
  });

  it('refuses a certificate it does not trust', async () => {
    const untrusted: WebhookSettings = {
      key,
      resolve: receiverResolver(),
      unsafeForTests: { allowAddress: (a) => a === '127.0.0.1', ca: '' },
    };
    expect(await send(untrusted)).toMatchObject({ ok: false, problem: 'connection' });
  });
});
