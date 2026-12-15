// The HTML part says exactly what the text part says, with the same link. A
// sign-in link of this app is a button, with the address written out under
// it; every other address stays an ordinary link.
import { describe, expect, it } from 'vitest';
import { EMAIL_LOGO_PATH, textToHtml, withBrandedHtml } from '../../src/email/html.ts';
import { renderEmail } from '../../src/email/templates.ts';
import { MemoryTransport } from '../../src/email/transport.ts';

const PUBLIC_URL = 'https://app.entrisa.test';

const unescape = (s: string) =>
  s
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');

/** The words a reader of the HTML sees, as plain text: one block per paragraph or button. */
function readable(html: string): string {
  const body = html.slice(
    html.indexOf('<div style="padding-bottom:20px">'),
    html.lastIndexOf('</div>'),
  );
  return unescape(
    body
      .replace(/<div style="padding-bottom:20px">.*?<\/div>\n/, '')
      .replace(/<\/(p|table)>\n<(p|table)[^>]*>/g, '\n\n')
      .replace(/<br>/g, '\n')
      .replace(/<[^>]+>/g, ''),
  ).trim();
}

const link = 'https://app.entrisa.test/auth/abc?x=1&y=2';
const escapedLink = link.replace(/&/g, '&amp;');
const data = { link, organizationName: 'Diaz & Sons <Plant 1>', name: 'Ana', invitedBy: 'Sam' };
const samples = (['en', 'es'] as const).flatMap((language) =>
  (['login_link', 'welcome_link', 'invite_link'] as const).map((template) => ({
    name: `${template} / ${language}`,
    template,
    language,
    email: renderEmail(template, data, language),
  })),
);

const LABELS = {
  login_link: { en: 'Sign in to Entrisa', es: 'Iniciar sesión en Entrisa' },
  welcome_link: { en: 'Confirm email and sign in', es: 'Confirmar correo y entrar' },
  invite_link: { en: 'Accept invite', es: 'Aceptar invitación' },
} as const;

describe('a sign-in email’s HTML', () => {
  for (const { name, template, language, email } of samples) {
    it(`${name}: a button with its own words, the address under it, the rest as the text says`, () => {
      expect(email.cta?.label).toBe(LABELS[template][language]);
      const html = textToHtml(email.text, PUBLIC_URL, email.cta);
      // The button: a one-cell table, the link itself carrying the href.
      expect(html).toContain('<table role="presentation"');
      expect(html).toContain(`<a href="${escapedLink}" style="display:inline-block;`);
      expect(html).toMatch(new RegExp(`>${LABELS[template][language]}</a></td></tr></table>`));
      // Under it, the fallback line and the address written out.
      expect(html).toContain(`>${email.cta?.fallback ?? ''}<br><a href="${escapedLink}"`);
      // A reader sees the same words as the text part, with the button's label
      // and the fallback line where the link stood.
      expect(readable(html)).toBe(
        email.text.replace(
          link,
          `${email.cta?.label ?? ''}\n\n${email.cta?.fallback ?? ''}\n${link}`,
        ),
      );
      expect(html).not.toContain('<Plant 1>');
    });
  }

  it('has no inline style that needs classes, images or scripts in the button', () => {
    const html = textToHtml(`Sign in:\n\n${link}`, PUBLIC_URL);
    const table = html.slice(html.indexOf('<table'), html.indexOf('</table>'));
    expect(table).not.toMatch(/class=|<img|<script/);
    expect(table).toContain('background:#036E7E');
    expect(table).toContain('color:#ffffff');
    expect(table).toContain('font-size:16px');
    expect(table).toContain('font-weight:700');
    expect(table).toContain('padding:12px 24px');
    expect(table).toContain('border-radius:8px');
    expect(table).toContain('mso-padding-alt:12px 24px');
  });

  it('says "Sign in" when the email names no button', () => {
    const html = textToHtml(`Hello\n\n${link}`, PUBLIC_URL);
    expect(html).toContain('>Sign in</a></td></tr></table>');
    expect(html).toContain('Button not working? Paste this link into your browser:');
  });

  it('escapes the button’s words and its address', () => {
    const html = textToHtml(`Hi\n\n${link}`, PUBLIC_URL, {
      label: '<b>Go</b> & "sign" in',
      fallback: 'Paste <this>:',
    });
    expect(html).toContain('>&lt;b&gt;Go&lt;/b&gt; &amp; &quot;sign&quot; in</a>');
    expect(html).toContain('>Paste &lt;this&gt;:<br>');
    expect(html).toContain(`href="${escapedLink}"`);
    expect(html).not.toContain('<b>Go</b>');
  });
});

describe('other addresses', () => {
  it('of ours stay ordinary teal links: unsubscribe, legal, marketing', () => {
    for (const url of [
      'https://app.entrisa.test/api/leads/unsubscribe/abc',
      'https://entrisa.com/privacy',
      'https://entrisa.com/',
      'https://entrisa.com/support',
    ]) {
      const html = textToHtml(`Hi\n\n${url}`, PUBLIC_URL);
      expect(html, url).not.toContain('<table');
      expect(html, url).toContain(`<a href="${url}" style="color:#036E7E;word-break:break-all">`);
    }
  });

  it('of anyone else stay plain escaped text, never a link or a button (the Dec 11 audit)', () => {
    for (const url of [
      'https://evil.example',
      'https://elsewhere.test/auth/abc',
      'http://entrisa.com.evil.example/x',
      'https://app.entrisa.test.evil.example/auth/abc',
    ]) {
      const html = textToHtml(`Visit ${url} today\n\n${url}`, PUBLIC_URL);
      expect(html, url).not.toContain('<a ');
      expect(html, url).not.toContain('<table');
      expect(html, url).toContain(url);
    }
  });

  it('a sign-in link inside a sentence stays a link: only a link on its own becomes a button', () => {
    const html = textToHtml(`Open ${link} to sign in.`, PUBLIC_URL);
    expect(html).not.toContain('<table');
    expect(html).toContain(`<a href="${escapedLink}"`);
  });

  it('never uses the old link colour', () => {
    expect(textToHtml(`Hi https://entrisa.com/\n\n${link}`, PUBLIC_URL)).not.toMatch(/0f766e/i);
  });
});

describe('every email', () => {
  it('heads with the PNG logo from the app’s own address, named for screen readers', () => {
    const html = textToHtml('Hello', PUBLIC_URL);
    expect(html).toContain(`<img src="${PUBLIC_URL}${EMAIL_LOGO_PATH}"`);
    expect(html).toContain('alt="Entrisa"');
    expect(EMAIL_LOGO_PATH).toMatch(/\.png$/);
  });

  it('gets the HTML part when sent, with its own button, and keeps the text part as it was', async () => {
    const memory = new MemoryTransport();
    const email = renderEmail('login_link', { link, organizationName: 'Acme', name: 'Sam' }, 'en');
    await withBrandedHtml(memory, PUBLIC_URL).send({ to: 'sam@example.com', ...email });
    const [sent] = memory.sent;
    expect(sent?.text).toBe(email.text);
    expect(sent?.text).toContain(link);
    expect(sent?.subject).toBe(email.subject);
    expect(sent?.html).toContain('>Sign in to Entrisa</a></td></tr></table>');
  });

  it('a plain email (no sign-in link) reads exactly as its text', () => {
    const text =
      'Hi Ana,\n\nDana Whitfield arrived at 8:42 AM.\n\nSee https://entrisa.com/ for more.';
    expect(readable(textToHtml(text, PUBLIC_URL))).toBe(text);
  });
});
