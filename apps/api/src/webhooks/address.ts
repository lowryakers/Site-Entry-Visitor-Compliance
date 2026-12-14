// Where a webhook may go (decision 0077): a public https address, never this
// server's own network. Checked when the address is saved and again, against
// a fresh DNS answer, at every delivery, so a name that later points inside
// (DNS rebinding) is refused at the moment it would be used.
import { lookup } from 'node:dns/promises';
import { BlockList, isIP } from 'node:net';
import type { WebhookRefusal } from '@app/shared';

export interface ResolvedAddress {
  address: string;
  family: 4 | 6;
}

/** Every address a name points at. Tests replace it; nothing else does. */
export type Resolver = (hostname: string) => Promise<ResolvedAddress[]>;

export const systemResolver: Resolver = async (hostname) =>
  (await lookup(hostname, { all: true, order: 'verbatim' })).map((a) => ({
    address: a.address,
    family: a.family === 6 ? 6 : 4,
  }));

// Not the public internet: private, loopback, link-local (cloud metadata at
// 169.254.169.254 and fd00:ec2::254 included), shared, documentation,
// benchmarking, multicast and reserved ranges, and every IPv6 form that wraps
// an IPv4 address (mapped, compatible, NAT64, 6to4, Teredo), whatever it wraps.
// One list per family: a BlockList checks an IPv4 address against its IPv6
// rules as IPv4-mapped, so '::ffff:0:0/96' in a shared list would match all.
const NOT_PUBLIC_V4 = new BlockList();
const NOT_PUBLIC_V6 = new BlockList();
for (const [net, bits] of [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
] as const)
  NOT_PUBLIC_V4.addSubnet(net, bits, 'ipv4');
for (const [net, bits] of [
  ['::', 96], // unspecified, loopback and IPv4-compatible
  ['::ffff:0:0', 96], // IPv4-mapped
  ['64:ff9b::', 96], // NAT64
  ['64:ff9b:1::', 48], // local NAT64
  ['100::', 64], // discard
  ['2001::', 32], // Teredo
  ['2001:2::', 48], // benchmarking
  ['2001:db8::', 32], // documentation
  ['2002::', 16], // 6to4
  ['3fff::', 20], // documentation
  ['fc00::', 7], // unique local (fd00:ec2::254 among them)
  ['fe80::', 10], // link-local
  ['fec0::', 10], // site-local
  ['ff00::', 8], // multicast
] as const)
  NOT_PUBLIC_V6.addSubnet(net, bits, 'ipv6');

/** True for an address on the public internet, false for anything else, unparseable included. */
export function isPublicAddress(address: string): boolean {
  // A zone id ('fe80::1%eth0') names an interface on this machine: never public.
  if (address.includes('%')) return false;
  const family = isIP(address);
  if (family === 0) return false;
  return family === 6
    ? !NOT_PUBLIC_V6.check(address, 'ipv6')
    : !NOT_PUBLIC_V4.check(address, 'ipv4');
}

/** Names that always mean somewhere inside. */
const INTERNAL_NAME = /(^|\.)(localhost|local|internal|intranet|lan|home\.arpa|corp)$/i;

/** The host as the network sees it: IPv6 literals lose their brackets. */
export const bareHost = (url: URL) => url.hostname.replace(/^\[(.*)\]$/, '$1');

/**
 * The checks an address passes before it is saved: an https URL with no
 * login in it, naming a host whose every address is public. Returns the URL
 * as it will be stored, or why not.
 */
export async function checkWebhookUrl(
  raw: string,
  resolve: Resolver,
  allowAddress: (address: string) => boolean = isPublicAddress,
): Promise<{ ok: true; url: string } | { ok: false; reason: WebhookRefusal }> {
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return { ok: false, reason: 'not_an_address' };
  }
  if (url.protocol !== 'https:') return { ok: false, reason: 'not_https' };
  if (url.username || url.password) return { ok: false, reason: 'has_credentials' };
  const host = bareHost(url);
  if (!host) return { ok: false, reason: 'not_an_address' };
  if (isIP(host)) {
    return allowAddress(host)
      ? { ok: true, url: url.href }
      : { ok: false, reason: 'private_address' };
  }
  if (INTERNAL_NAME.test(host) || !host.includes('.'))
    return { ok: false, reason: 'private_address' };
  const found = await resolveAll(host, resolve);
  if (found === null || found.length === 0) return { ok: false, reason: 'unknown_host' };
  if (!found.every((a) => allowAddress(a.address))) return { ok: false, reason: 'private_address' };
  return { ok: true, url: url.href };
}

/** A DNS answer within 3 seconds, or null. */
export async function resolveAll(
  host: string,
  resolve: Resolver,
): Promise<ResolvedAddress[] | null> {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      resolve(host),
      new Promise<null>((done) => {
        timer = setTimeout(() => {
          done(null);
        }, 3000);
      }),
    ]);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}
