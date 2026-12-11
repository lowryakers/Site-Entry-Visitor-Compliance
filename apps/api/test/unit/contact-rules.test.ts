// The one definition of a visitor's contact details (decision 0044), shared by
// the phone and the API: packages/shared/src/rules.ts.
import { hasContact, looksLikeEmail, looksLikePhone } from '@app/shared/rules';
import { describe, expect, it } from 'vitest';

describe('looksLikePhone', () => {
  it.each([
    '+1 (435) 851-0275',
    '435.851.0275',
    '435 851 0275',
    '4358510275',
    '+52 55 1234 5678',
    '851-0275',
  ])('accepts %s', (v) => {
    expect(looksLikePhone(v)).toBe(true);
  });
  it.each([
    '12345',
    'abc',
    '',
    '   ',
    '555-CALL-NOW',
    '1234567890123456',
    '++14358510275',
    '435 851 0275 ext 2',
  ])('refuses %j', (v) => {
    expect(looksLikePhone(v)).toBe(false);
  });
});

describe('looksLikeEmail', () => {
  it.each(['a@b.co', 'ana.ruiz@example.com'])('accepts %s', (v) => {
    expect(looksLikeEmail(v)).toBe(true);
  });
  it.each(['a@b', 'abc', 'a b@c.co', '@b.co', ''])('refuses %j', (v) => {
    expect(looksLikeEmail(v)).toBe(false);
  });
});

describe('hasContact', () => {
  it('needs at least one, and each one given must look right', () => {
    expect(hasContact('', '')).toBe(false);
    expect(hasContact(undefined, undefined)).toBe(false);
    expect(hasContact('  ', ' ')).toBe(false);
    expect(hasContact('a@b.co', '')).toBe(true);
    expect(hasContact('', '+1 (435) 851-0275')).toBe(true);
    expect(hasContact('a@b.co', '435.851.0275')).toBe(true);
    // A typed value that is wrong is never ignored because the other is right.
    expect(hasContact('a@b', '435.851.0275')).toBe(false);
    expect(hasContact('a@b.co', '12345')).toBe(false);
    expect(hasContact('abc', '')).toBe(false);
  });
});
