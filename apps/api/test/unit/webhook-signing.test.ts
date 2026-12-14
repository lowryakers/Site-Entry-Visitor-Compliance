// The webhook's signature and its secret at rest (decision 0074).
import { randomBytes, randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  decryptSecret,
  encryptSecret,
  newWebhookSecret,
  signatureHeader,
  verifySignature,
} from '../../src/webhooks/signing.ts';

const at = new Date('2023-11-14T22:13:20Z'); // unix 1700000000
const body = '{"event":"visit.signed_in"}';

describe('the signature', () => {
  it('matches a vector worked out with openssl, not with this code', () => {
    // printf '%s' '1700000000.{"event":"visit.signed_in"}' | openssl dgst -sha256 -hmac 'whsec_test_vector'
    expect(signatureHeader('whsec_test_vector', body, at)).toBe(
      't=1700000000,v1=b7039f2b3f321782f2c609fa0ed813ec49d8f67fb53f5963da3a680661617b3d',
    );
  });

  it('is verified with the right secret and body, within five minutes', () => {
    const secret = newWebhookSecret();
    const header = signatureHeader(secret, body, at);
    expect(verifySignature(secret, body, header, at)).toBe(true);
    expect(verifySignature(secret, body, header, new Date(at.getTime() + 299_000))).toBe(true);
  });

  it('is refused for another secret, a changed body, a replay or a malformed header', () => {
    const secret = newWebhookSecret();
    const header = signatureHeader(secret, body, at);
    expect(verifySignature(newWebhookSecret(), body, header, at)).toBe(false);
    expect(verifySignature(secret, body.replace('in', 'out'), header, at)).toBe(false);
    // The same delivery replayed six minutes later.
    expect(verifySignature(secret, body, header, new Date(at.getTime() + 360_000))).toBe(false);
    // A new time with the old signature: the time is signed too.
    expect(verifySignature(secret, body, header.replace('t=1700000000', 't=1700000100'), at)).toBe(
      false,
    );
    expect(verifySignature(secret, body, 'v1=abc', at)).toBe(false);
    expect(verifySignature(secret, body, '', at)).toBe(false);
  });

  it('makes a fresh secret each time', () => {
    const a = newWebhookSecret();
    expect(a).toMatch(/^whsec_[A-Za-z0-9_-]{43}$/);
    expect(newWebhookSecret()).not.toBe(a);
  });
});

describe('the secret at rest', () => {
  const key = randomBytes(32);
  const bound = { orgId: randomUUID(), endpointId: randomUUID() };

  it('is stored encrypted and comes back with the same key and row', () => {
    const secret = newWebhookSecret();
    const stored = encryptSecret(key, secret, bound);
    expect(stored).not.toContain(secret.slice(6));
    expect(stored).toMatch(/^v1\./);
    expect(decryptSecret(key, stored, bound)).toBe(secret);
    // A new IV every time: the same secret never looks the same twice.
    expect(encryptSecret(key, secret, bound)).not.toBe(stored);
  });

  it('does not open with another key, or moved to another site or endpoint', () => {
    const stored = encryptSecret(key, newWebhookSecret(), bound);
    expect(() => decryptSecret(randomBytes(32), stored, bound)).toThrow();
    expect(() => decryptSecret(key, stored, { ...bound, orgId: randomUUID() })).toThrow();
    expect(() => decryptSecret(key, stored, { ...bound, endpointId: randomUUID() })).toThrow();
    const [v, iv, tag, sealed] = stored.split('.');
    const flipped = `${v}.${iv}.${tag}.${(sealed ?? '').startsWith('A') ? 'B' : 'A'}${(sealed ?? '').slice(1)}`;
    expect(() => decryptSecret(key, flipped, bound)).toThrow();
  });
});
