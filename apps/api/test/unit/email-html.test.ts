// The HTML part says exactly what the text part says, with the same link.
import { describe, expect, it } from 'vitest';
import { EMAIL_LOGO_PATH, textToHtml, withBrandedHtml } from '../../src/email/html.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { MemoryTransport } from '../../src/email/transport.ts';

const PUBLIC_URL = 'https://app.entrisa.test';

/** The words a reader of the HTML sees, as plain text. */
function readable(html: string): string {
  const body = html.slice(html.indexOf('<p'), html.lastIndexOf('</p>') + 4);
  return body
    .replace(/<\/p>\n<p[^>]*>/g, '\n\n')
    .replace(/<br>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

const link = 'https://app.entrisa.test/auth/abc?x=1&y=2';
const samples = (['en', 'es'] as const).flatMap((language) =>
  (['login_link', 'welcome_link'] as const).map((template) => ({
    name: `${template} / ${language}`,
    text: renderEmail(
      template,
      { link, organizationName: 'Diaz & Sons <Plant 1>', name: 'Ana' },
      language,
    ).text,
  })),
);

describe('the HTML version of an email', () => {
  for (const { name, text } of samples) {
    it(`${name}: same words, same link, nothing unescaped`, () => {
      const html = textToHtml(text, PUBLIC_URL);
      expect(readable(html)).toBe(text);
      expect(html).toContain(`<a href="${link.replace(/&/g, '&amp;')}"`);
      expect(html).not.toContain('<Plant 1>');
    });
  }

  it('heads with the PNG logo from the app’s own address, named for screen readers', () => {
    const html = textToHtml('Hello', PUBLIC_URL);
    expect(html).toContain(`<img src="${PUBLIC_URL}${EMAIL_LOGO_PATH}"`);
    expect(html).toContain('alt="Entrisa"');
    expect(EMAIL_LOGO_PATH).toMatch(/\.png$/);
  });

  it('is added to every email sent, and the text part is kept as it was', async () => {
    const memory = new MemoryTransport();
    const email = renderEmail('login_link', { link, organizationName: 'Acme', name: 'Sam' }, 'en');
    await withBrandedHtml(memory, PUBLIC_URL).send({ to: 'sam@example.com', ...email });
    const [sent] = memory.sent;
    expect(sent?.text).toBe(email.text);
    expect(sent?.subject).toBe(email.subject);
    expect(readable(sent?.html ?? '')).toBe(email.text);
  });
});
