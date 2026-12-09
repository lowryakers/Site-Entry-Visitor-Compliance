// The one text (decision 0023): ASCII, within its segments, with the STOP
// line; and Twilio's requests and signatures, with fetch and node:crypto.
import { LANGUAGES } from '@app/shared/locale';
import { describe, expect, it, vi } from 'vitest';
import {
  MAX_SEGMENTS,
  renderSms,
  segmentsOf,
  SMS_HELP,
  toAscii,
} from '../../src/leads/sms/copy.ts';
import { isHelp, isStop } from '../../src/leads/sms/inbound.ts';
import { twilioSignature, twilioSmsProvider } from '../../src/leads/sms/provider.ts';

const twilio = { accountSid: 'AC123', authToken: 'secret-token', messagingServiceSid: 'MG456' };

describe('the one text', () => {
  const samples = [
    ['Ana', 'Ruiz Cold Storage'],
    ['José', 'Cámaras Frías del Norte S.A. de C.V.'],
    ['Zoë', 'A'.repeat(200)],
  ] as const;

  it.each(LANGUAGES.flatMap((l) => samples.map(([first, org]) => [l, first, org] as const)))(
    '%s, %s at %s: ASCII, within its segments, signed, with the STOP line',
    (language, first, org) => {
      const text = renderSms(language, first, org);
      expect(/^[\x20-\x7e]*$/.test(text)).toBe(true);
      expect(segmentsOf(text)).toBeLessThanOrEqual(MAX_SEGMENTS[language]);
      expect(text).toContain(language === 'en' ? 'Reply STOP' : 'Responda STOP');
      expect(text).toContain('Lowry');
      expect(text).not.toContain('{');
      expect(text).not.toContain('$');
    },
  );

  it('is one message in English', () => {
    expect(MAX_SEGMENTS.en).toBe(1);
    expect(renderSms('en', 'Ana', 'A'.repeat(200)).length).toBeLessThanOrEqual(160);
  });

  it('folds accents rather than switching the whole message to 70 characters', () => {
    expect(toAscii('José Núñez')).toBe('Jose Nunez');
    expect(renderSms('es', 'José', 'Frío S.A.')).toContain('Hola Jose, ');
  });

  it('answers HELP in ASCII too', () => {
    for (const l of LANGUAGES) expect(/^[\x20-\x7e]*$/.test(SMS_HELP[l])).toBe(true);
  });
});

describe('what a text back means', () => {
  it.each(['STOP', 'stop', 'Stop.', 'STOPALL', 'UNSUBSCRIBE', 'CANCEL', 'END', 'QUIT'])(
    '"%s" is STOP',
    (body) => {
      expect(isStop(body)).toBe(true);
    },
  );
  it.each(['please stop texting me', "Don't text me", 'no more texts', 'No me escriba'])(
    '"%s" is STOP too',
    (body) => {
      expect(isStop(body)).toBe(true);
    },
  );
  it.each(['Thanks, will set it up today', 'When does it stop raining', 'the end of the dock'])(
    '"%s" is not',
    (body) => {
      expect(isStop(body)).toBe(false);
    },
  );
  it('HELP, INFO and AYUDA ask for help', () => {
    expect(['HELP', 'help?', 'INFO', 'Ayuda'].every(isHelp)).toBe(true);
    expect(isHelp('can you help me set up')).toBe(false);
  });
});

describe('Twilio', () => {
  it('sends through the Messages API with the messaging service, form-encoded', async () => {
    const f = vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 201 })));
    await twilioSmsProvider(twilio, f).send({
      to: '+18015550123',
      body: 'Hi',
      idempotencyKey: 'k',
    });
    const [url, init] = f.mock.calls[0] ?? [];
    expect(url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC123/Messages.json');
    expect(init?.body).toBe('To=%2B18015550123&MessagingServiceSid=MG456&Body=Hi');
    expect((init?.headers as Record<string, string>).authorization).toBe(
      `Basic ${Buffer.from('AC123:secret-token').toString('base64')}`,
    );
  });

  it('never puts the token or the number in an error', async () => {
    const f = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('bad secret-token for +18015550123', { status: 400 })),
    );
    const err = await twilioSmsProvider(twilio, f)
      .send({ to: '+18015550123', body: 'Hi', idempotencyKey: 'k' })
      .catch((e: unknown) => e as Error);
    expect(String(err)).not.toContain('secret-token');
    expect(String(err)).not.toContain('+18015550123');
  });

  it('accepts an inbound text only with its signature over the URL and sorted fields', () => {
    const url = 'https://app.entrisa.test/api/leads/sms/inbound';
    const params = { From: '+18015550123', To: '+18015550000', Body: 'STOP' };
    const signature = twilioSignature(twilio.authToken, url, params);
    const provider = twilioSmsProvider(twilio);
    const signed = { url, params, headers: { 'x-twilio-signature': signature } };
    expect(provider.verifyInbound(signed)).toEqual({ from: '+18015550123', body: 'STOP' });
    // Changed body, other URL, other token, or none at all: refused.
    expect(provider.verifyInbound({ ...signed, params: { ...params, Body: 'HELP' } })).toBeNull();
    expect(provider.verifyInbound({ ...signed, url: `${url}?x=1` })).toBeNull();
    expect(twilioSmsProvider({ ...twilio, authToken: 'other' }).verifyInbound(signed)).toBeNull();
    expect(provider.verifyInbound({ url, params, headers: {} })).toBeNull();
    // The order fields arrive in does not matter; they are sorted by name.
    expect(twilioSignature('t', url, { b: '2', a: '1' })).toBe(
      twilioSignature('t', url, { a: '1', b: '2' }),
    );
  });
});
