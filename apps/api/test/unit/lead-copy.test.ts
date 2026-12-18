// Every follow-up email, in both languages, as it would be sent (decision
// 0023): signed by Lowry, every variable filled, no price, and the postal
// address and a working unsubscribe link in every one.
import { LANGUAGES } from '@app/shared/locale';
import { describe, expect, it } from 'vitest';
import { EMAILS, renderLeadEmail } from '../../src/leads/copy.ts';
import type { EmailKey } from '../../src/leads/rules.ts';
import { copyVarsFor } from '../../src/leads/senders.ts';
import { verifyUnsubscribeToken } from '../../src/leads/unsubscribe.ts';

const SECRET = 'test-signing-secret';
const vars = copyVarsFor(
  { name: 'Ana María Ruiz', company: 'Ruiz Cold Storage', email: 'ana@example.com' },
  'https://app.entrisa.test/',
  SECRET,
);
const every = (Object.keys(EMAILS) as EmailKey[]).flatMap((key) =>
  LANGUAGES.map((language) => ({ key, language, ...renderLeadEmail(key, language, vars) })),
);

describe('every follow-up email, in English and Spanish', () => {
  it('covers all five touches in both languages', () => {
    expect(every.map((e) => `${e.key}/${e.language}`)).toHaveLength(10);
  });

  it.each(every)('$key / $language: filled, signed, no price', ({ subject, text }) => {
    for (const part of [subject, text]) {
      expect(part).not.toMatch(/\{\w+\}/);
      expect(part).not.toContain('$');
      expect(part).not.toMatch(/\b39\b|\b390\b|per month|al mes/);
    }
    expect(text).toMatch(/\n\nLowry\nEntrisa\n\n--\n/);
    expect(text.startsWith('Hi Ana,') || text.startsWith('Hola Ana:')).toBe(true);
  });

  it.each(every)(
    '$key / $language: postal address and an unsubscribe link that works',
    ({ text }) => {
      // Ends with the sender's mailing address, then the unsubscribe line.
      const lines = text.trimEnd().split('\n');
      expect(lines.at(-3)).toBe('--');
      expect(lines.at(-2)).toBe(
        'Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111',
      );
      expect(lines.at(-1)).toMatch(
        /^(?:Don't want these emails\? Unsubscribe|¿No quiere recibir estos correos\? Darse de baja): https:\/\/app\.entrisa\.test\/leads\/unsubscribe\//,
      );
      expect(text).not.toContain('Vineyard');
      const link = /https:\/\/app\.entrisa\.test\/leads\/unsubscribe\/([\w.-]+)/.exec(text);
      expect(link).not.toBeNull();
      expect(verifyUnsubscribeToken(SECRET, link?.[1] ?? '')).toMatch(/^[0-9a-f]{64}$/);
      // The link names neither the address nor the lead.
      expect(link?.[0]).not.toContain('ana');
    },
  );

  it('points only at pages the app already has', () => {
    expect(vars).toMatchObject({
      login_url: 'https://app.entrisa.test/login',
      setup_url: 'https://app.entrisa.test/app',
      qr_url: 'https://app.entrisa.test/app/qr',
      billing_url: 'https://app.entrisa.test/app/billing',
    });
  });

  it('keeps Lowry’s wording exactly', () => {
    const e1 = renderLeadEmail('V1-E1', 'en', vars);
    expect(e1.subject).toBe('Quick question about Ruiz Cold Storage');
    expect(e1.text).toContain(
      'Quick question: what do you need visitors to do when they arrive? Sign your rules, answer screening questions, hand over an insurance certificate, or something else?',
    );
    expect(renderLeadEmail('V1-E5', 'es', vars).subject).toBe(
      'Su prueba de Entrisa termina en 3 días',
    );
  });
});
