// The log email transport (decision 0123): which template went to which
// domain and how long it was, never the address, the subject, the text or a
// link. A sign-in link in a log is a session for whoever reads the log.
import { expect, it } from 'vitest';
import { logTransport } from '../../src/email/transport.ts';
import { renderEmail } from '../../src/email/templates.ts';

const FAKE_LINK = 'https://app.example.test/auth/FAKETOKENsigninNOTREAL';

function capture() {
  const lines: string[] = [];
  return {
    lines,
    log: {
      info: (obj: object, msg: string) => {
        lines.push(JSON.stringify({ ...obj, msg }));
      },
    },
  };
}

it('writes the template, the recipient domain and the length: no URL, no body, no address', async () => {
  const { lines, log } = capture();
  await logTransport(log).send({
    to: 'Fake.Person@Example.TEST',
    template: 'login_link',
    subject: 'Your sign-in link for Fake Site',
    text: `Hello Fake Person,\n\nSign in: ${FAKE_LINK}\n`,
  });
  expect(lines).toHaveLength(1);
  const line = lines[0] ?? '';
  expect(JSON.parse(line)).toEqual({
    email: {
      template: 'login_link',
      toDomain: 'example.test',
      characters: expect.any(Number) as number,
    },
    msg: 'email (EMAIL_TRANSPORT=log; not delivered)',
  });
  expect(line).not.toMatch(/https?:\/\//);
  expect(line).not.toContain('FAKETOKENsigninNOTREAL');
  expect(line).not.toContain('Fake Person');
  expect(line).not.toContain('Fake.Person');
  expect(line).not.toContain('Fake Site');
});

it('a real rendered sign-in email logs its template name and nothing of its text', async () => {
  const { lines, log } = capture();
  const rendered = renderEmail(
    'login_link',
    { name: 'Fake Person', organizationName: 'Fake Site', link: FAKE_LINK },
    'en',
  );
  await logTransport(log).send({ to: 'someone@example.test', ...rendered });
  const line = lines.join('\n');
  expect(line).toContain('"template":"login_link"');
  expect(line).not.toMatch(/https?:\/\//);
  expect(line).not.toContain(rendered.subject);
  expect(line).not.toContain('someone@');
});
