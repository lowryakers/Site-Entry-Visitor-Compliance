// The HTML part of every email, made from its plain text: the same words and
// the same link, under a small Entrisa logo. Templates stay plain text (one
// source of wording); the text part is still sent, for clients that block HTML.
import type { Cta } from './templates.ts';
import type { EmailTransport, OutgoingEmail } from './transport.ts';

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// A PNG: many mail clients (Gmail, Outlook) do not show SVG images.
// The teal-tile logo v2 (docs/brand/BRAND-GUIDE.md); the old
// entrisa-logo-horizontal-light.png stays served for emails already sent.
export const EMAIL_LOGO_PATH = '/brand/entrisa-logo-horizontal-teal-v2.png';

const TEAL = '#0B3B3C';
const FONT = "-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif";
/** When a template names no button: the plain words, in English. */
const DEFAULT_CTA: Cta = {
  label: 'Sign in',
  fallback: 'Button not working? Paste this link into your browser:',
};

const link = (url: string) =>
  `<a href="${url}" style="color:${TEAL};word-break:break-all">${url}</a>`;

/** The only sites an email links to: this app and the public website. */
const LINKED_ORIGINS = ['https://entrisa.com'];

/**
 * A web address in the text becomes a link only when it is ours. Any other
 * (one a customer typed into a name, say) stays plain, escaped text, so an
 * Entrisa email never carries someone else's link (the Dec 11 audit).
 */
function linkIfOurs(url: string, publicUrl: string): string {
  try {
    const origin = new URL(url).origin;
    return origin === new URL(publicUrl).origin || LINKED_ORIGINS.includes(origin)
      ? link(url)
      : url;
  } catch {
    return url;
  }
}

/** A sign-in link of this app: a paragraph that is only that address. */
function signInLink(paragraph: string, publicUrl: string): string | null {
  const text = paragraph.trim();
  if (!/^https?:\/\/\S+$/.test(text)) return null;
  try {
    const url = new URL(text);
    return url.origin === new URL(publicUrl).origin && url.pathname.startsWith('/auth/')
      ? text
      : null;
  } catch {
    return null;
  }
}

/**
 * A button that holds up in Gmail, Apple Mail and Outlook: a one-cell table
 * with inline styles and no images, the link itself carrying the colour so
 * the whole button is the link. Outlook squares the corners, which is fine.
 * Under it, the address written out, for clients that drop styles.
 */
function button(url: string, cta: Cta): string {
  const href = escape(url);
  return `<table role="presentation" border="0" cellspacing="0" cellpadding="0" style="margin:0 0 12px"><tr><td align="center" bgcolor="${TEAL}" style="border-radius:8px;background:${TEAL};mso-padding-alt:12px 24px"><a href="${href}" style="display:inline-block;padding:12px 24px;border-radius:8px;background:${TEAL};color:#ffffff;font-family:${FONT};font-size:16px;font-weight:700;line-height:1.25;text-decoration:none">${escape(cta.label)}</a></td></tr></table>
<p style="margin:0 0 16px;font-size:13px;line-height:1.5;color:#475569">${escape(cta.fallback)}<br>${link(href)}</p>`;
}

/**
 * Escaped text, paragraphs kept, and each of our own web addresses a link. A
 * paragraph that is only one of this app's sign-in links (/auth/…) becomes a
 * button instead, with the email's own label; any other address of ours stays
 * an ordinary link, and anyone else's stays text.
 */
export function textToHtml(text: string, publicUrl: string, cta?: Cta): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map((p) => {
      const signIn = signInLink(p, publicUrl);
      if (signIn) return button(signIn, cta ?? DEFAULT_CTA);
      return `<p style="margin:0 0 16px">${escape(p)
        .replace(/https?:\/\/[^\s<]+/g, (url) => linkIfOurs(url, publicUrl))
        .replace(/\n/g, '<br>')}</p>`;
    })
    .join('\n');
  const logo = escape(new URL(EMAIL_LOGO_PATH, publicUrl).toString());
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#ffffff">
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:${FONT};font-size:16px;line-height:1.5;color:#0f172a">
<div style="padding-bottom:20px"><img src="${logo}" width="136" height="32" alt="Entrisa" style="display:block;border:0;height:32px;width:136px"></div>
${paragraphs}
</div>
</body></html>`;
}

/** Adds the HTML part to whatever the wrapped transport sends. */
export function withBrandedHtml(transport: EmailTransport, publicUrl: string): EmailTransport {
  return {
    send: (email: OutgoingEmail) =>
      transport.send({
        ...email,
        html: email.html ?? textToHtml(email.text, publicUrl, email.cta),
      }),
  };
}
