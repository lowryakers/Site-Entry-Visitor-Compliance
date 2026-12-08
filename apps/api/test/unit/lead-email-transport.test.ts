// The follow-up path and the transactional path never cross (decision 0023),
// lead emails carry Reply-To and one-click unsubscribe, and the default
// configuration sends nothing at all.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig, ServerConfig } from '../../src/config.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { resendTransport } from '../../src/email/transport.ts';
import {
  addressOf,
  logLeadTransport,
  postmarkLeadTransport,
  resendLeadTransport,
} from '../../src/leads/email-transport.ts';
import { leadSender } from '../../src/leads/senders.ts';

const SRC = fileURLToPath(new URL('../../src/', import.meta.url));
const filesIn = (dir: string): string[] =>
  readdirSync(join(SRC, dir), { withFileTypes: true }).flatMap((e) =>
    e.isDirectory()
      ? filesIn(join(dir, e.name))
      : e.name.endsWith('.ts')
        ? [join(dir, e.name)]
        : [],
  );
const imports = (file: string) =>
  [...readFileSync(join(SRC, file), 'utf8').matchAll(/from '([^']+)'/g)].map((m) => m[1] ?? '');

const okFetch = () =>
  vi.fn<typeof fetch>(() => Promise.resolve(new Response('{}', { status: 200 })));
const bodyOf = (f: ReturnType<typeof okFetch>) => {
  const body = f.mock.calls[0]?.[1]?.body;
  if (typeof body !== 'string') throw new Error('expected a JSON string body');
  return JSON.parse(body) as Record<string, unknown>;
};

const identity = {
  from: 'Lowry at Entrisa <hello@entrisa.com>',
  replyTo: 'lowry@example.com',
};
const email = {
  to: 'ana@example.com',
  subject: 'Quick question about Ruiz Cold Storage',
  text: 'Hi Ana,',
  unsubscribeUrl: 'https://app.entrisa.test/leads/unsubscribe/abc.def',
};

describe('two paths that never cross', () => {
  it('lead code never imports the transactional email path, and it never imports lead code', () => {
    for (const file of filesIn('leads'))
      expect(
        imports(file).filter((i) => i.includes('/email/')),
        file,
      ).toEqual([]);
    for (const file of filesIn('email'))
      expect(
        imports(file).filter((i) => i.includes('/leads/')),
        file,
      ).toEqual([]);
  });

  it('a sign-in email carries no unsubscribe headers and no follow-up sender', async () => {
    const f = okFetch();
    await resendTransport({ apiKey: 'k', from: 'Entrisa <hello@entrisa.com>' }, f).send({
      to: 'ana@example.com',
      ...renderEmail(
        'login_link',
        { link: 'https://app.entrisa.test/auth/x', organizationName: 'Acme', name: 'Ana' },
        'en',
      ),
    });
    const body = bodyOf(f);
    expect(body.from).toBe('Entrisa <hello@entrisa.com>');
    expect(body).not.toHaveProperty('headers');
    expect(body).not.toHaveProperty('reply_to');
  });
});

describe('a follow-up email', () => {
  it('through Resend: its own sender, Reply-To, and one-click unsubscribe', async () => {
    const f = okFetch();
    await resendLeadTransport({ ...identity, apiKey: 'k' }, f).send(email);
    expect(f.mock.calls[0]?.[0]).toBe('https://api.resend.com/emails');
    expect(bodyOf(f)).toEqual({
      from: identity.from,
      to: ['ana@example.com'],
      reply_to: 'lowry@example.com',
      subject: email.subject,
      text: 'Hi Ana,',
      headers: {
        'List-Unsubscribe': `<${email.unsubscribeUrl}>`,
        'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
      },
    });
  });

  it('through Postmark: the Broadcast stream, ReplyTo, and the same headers', async () => {
    const f = okFetch();
    await postmarkLeadTransport({ ...identity, serverToken: 't', stream: 'broadcast' }, f).send(
      email,
    );
    expect(bodyOf(f)).toMatchObject({
      From: identity.from,
      ReplyTo: 'lowry@example.com',
      MessageStream: 'broadcast',
      Headers: [
        { Name: 'List-Unsubscribe', Value: `<${email.unsubscribeUrl}>` },
        { Name: 'List-Unsubscribe-Post', Value: 'List-Unsubscribe=One-Click' },
      ],
    });
  });

  it('never puts a key in an error', async () => {
    const f = vi.fn<typeof fetch>(() =>
      Promise.resolve(new Response('bad key sk_live_123', { status: 401 })),
    );
    await expect(
      resendLeadTransport({ ...identity, apiKey: 'sk_live_123' }, f).send(email),
    ).rejects.toThrow(/\[redacted\]/);
  });

  it('replies go to a person: EMAIL_FROM’s address when LEADS_REPLY_TO is unset', () => {
    expect(addressOf('Entrisa <hello@entrisa.com>')).toBe('hello@entrisa.com');
    expect(addressOf('lowry@example.com')).toBe('lowry@example.com');
  });
});

describe('dry run, the default', () => {
  const minimal = { DATABASE_URL: 'postgres://u:p@localhost/db' };

  it('is what an unset configuration means', () => {
    const c = parseConfig(ServerConfig, minimal);
    expect({
      enabled: c.LEADS_ENABLED,
      mode: c.LEADS_EMAIL_MODE,
      provider: c.LEADS_EMAIL_PROVIDER,
      phone: c.LEADS_PHONE_CAPTURE,
    }).toEqual({ enabled: false, mode: 'dry-run', provider: 'log', phone: false });
  });

  it('sends nothing: no request leaves', async () => {
    const spy = vi.spyOn(globalThis, 'fetch');
    const sender = leadSender({
      email: logLeadTransport({ info: () => undefined }),
      publicUrl: 'https://app.entrisa.test',
      signingSecret: 'test-signing-secret',
    });
    const result = await sender.send(
      {
        id: '00000000-0000-4000-8000-000000000000',
        org_id: '00000000-0000-4000-8000-000000000001',
        name: 'Ana Ruiz',
        email: 'ana@example.com',
        language: 'en',
        timezone: 'America/Denver',
        company: 'Ruiz Cold Storage',
        phone_e164: null,
        sms_consent_at: null,
        sms_consent_version: null,
        created_at: new Date(),
        status: 'active',
        stop_reason: null,
        replied_at: null,
      },
      'V1-E1',
    );
    expect(result).toEqual({ dryRun: true });
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });

  it.each([
    [{ LEADS_EMAIL_MODE: 'live' }, 'LEADS_ENABLED'],
    [{ LEADS_ENABLED: 'true', LEADS_EMAIL_MODE: 'live' }, 'LEADS_EMAIL_PROVIDER'],
    [
      { LEADS_ENABLED: 'true', LEADS_EMAIL_MODE: 'live', LEADS_EMAIL_PROVIDER: 'resend' },
      'RESEND_API_KEY',
    ],
    [
      {
        LEADS_ENABLED: 'true',
        LEADS_EMAIL_MODE: 'live',
        LEADS_EMAIL_PROVIDER: 'postmark',
        LEADS_SIGNING_SECRET: 'x'.repeat(32),
      },
      'POSTMARK_SERVER_TOKEN',
    ],
    [
      {
        LEADS_ENABLED: 'true',
        LEADS_EMAIL_MODE: 'live',
        LEADS_EMAIL_PROVIDER: 'resend',
        RESEND_API_KEY: 'k',
      },
      'LEADS_SIGNING_SECRET',
    ],
  ])('refuses to start live with %o, naming %s', (env, variable) => {
    expect(() => parseConfig(ServerConfig, { ...minimal, ...env })).toThrow(variable);
  });
});
