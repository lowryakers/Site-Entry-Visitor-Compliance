import { describe, expect, it } from 'vitest';
import { dispatchDueEmails, type Outbox, type QueuedEmail } from '../../src/email/dispatcher.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { MemoryTransport, type EmailTransport } from '../../src/email/transport.ts';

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
