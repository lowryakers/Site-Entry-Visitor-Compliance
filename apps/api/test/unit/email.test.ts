import { describe, expect, it } from 'vitest';
import { dispatchDueEmails, type Outbox, type QueuedEmail } from '../../src/email/dispatcher.ts';
import { renderEmail } from '../../src/email/templates.ts';
import {
  MemoryTransport,
  type EmailTransport,
  resendTransport,
} from '../../src/email/transport.ts';

const queued = (id: string): QueuedEmail => ({
  id,
  to_address: `${id}@example.com`,
  template: 'login_link',
  language: 'en',
  data: { link: 'https://site.example/auth/abc', organizationName: 'Acme', name: 'Sam' },
});

function fakeOutbox(emails: QueuedEmail[]) {
  const finished: [string, string | null][] = [];
  const outbox: Outbox = {
    claim: () => Promise.resolve(emails.splice(0)),
    finish: (id, error) => {
      finished.push([id, error]);
      return Promise.resolve();
    },
  };
  return { outbox, finished };
}

const quiet = { error: () => undefined };

describe('dispatching', () => {
  it('sends each claimed email and records success', async () => {
    const { outbox, finished } = fakeOutbox([queued('a'), queued('b')]);
    const transport = new MemoryTransport();
    expect(await dispatchDueEmails(outbox, transport, quiet)).toBe(2);
    expect(transport.sent.map((e) => e.to)).toEqual(['a@example.com', 'b@example.com']);
    expect(finished).toEqual([
      ['a', null],
      ['b', null],
    ]);
  });

  it('records a failure for retry, and carries on with the rest', async () => {
    const { outbox, finished } = fakeOutbox([queued('a'), queued('b')]);
    let calls = 0;
    const flaky: EmailTransport = {
      send: () => (++calls === 1 ? Promise.reject(new Error('provider down')) : Promise.resolve()),
    };
    await dispatchDueEmails(outbox, flaky, quiet);
    expect(finished).toEqual([
      ['a', 'provider down'],
      ['b', null],
    ]);
  });
});

describe('templates', () => {
  it('render the sign-in link in both languages', () => {
    const data = { link: 'https://site.example/auth/abc', organizationName: 'Acme', name: 'Sam' };
    expect(renderEmail('login_link', data, 'en').text).toContain('https://site.example/auth/abc');
    expect(renderEmail('login_link', data, 'es').subject).toContain('Acme');
  });

  it('refuse data a template cannot render', () => {
    expect(() => renderEmail('login_link', { link: 'not a url' }, 'en')).toThrow();
    expect(() => renderEmail('nope', {}, 'en')).toThrow(/Unknown email template/);
  });
});

describe('the Resend transport', () => {
  const KEY = 're_test_secret_key_123';
  const message = { to: 'sam@example.com', subject: 'Hello', text: 'Line one\n\nLine two' };

  it('posts the message to Resend with the key as a bearer token', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = ((url: string, init: RequestInit) => {
      calls.push({ url, init });
      return Promise.resolve(new Response('{"id":"abc"}', { status: 200 }));
    }) as unknown as typeof fetch;
    await resendTransport({ apiKey: KEY, from: 'Entrisa <hello@entrisa.com>' }, fake).send(message);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.url).toBe('https://api.resend.com/emails');
    expect(calls[0]?.init.method).toBe('POST');
    expect(calls[0]?.init.headers).toMatchObject({ authorization: `Bearer ${KEY}` });
    expect(JSON.parse(calls[0]?.init.body as string)).toEqual({
      from: 'Entrisa <hello@entrisa.com>',
      to: ['sam@example.com'],
      subject: 'Hello',
      text: 'Line one\n\nLine two',
    });
  });

  it('sends the HTML version when there is one', async () => {
    let body = '';
    const fake = ((_url: string, init: RequestInit) => {
      body = init.body as string;
      return Promise.resolve(new Response('{}', { status: 200 }));
    }) as unknown as typeof fetch;
    await resendTransport({ apiKey: KEY, from: 'x@entrisa.com' }, fake).send({
      ...message,
      html: '<p>Hi</p>',
    });
    expect(JSON.parse(body)).toMatchObject({ html: '<p>Hi</p>', text: message.text });
  });

  it('treats any non-2xx answer as a failure, without the key in the error', async () => {
    const fake = (() =>
      Promise.resolve(
        new Response(`{"message":"API key ${KEY} is invalid"}`, { status: 401 }),
      )) as unknown as typeof fetch;
    const send = resendTransport({ apiKey: KEY, from: 'x@entrisa.com' }, fake).send(message);
    await expect(send).rejects.toThrow(/^Resend 401: /);
    await expect(send).rejects.not.toThrow(KEY);
  });
});
