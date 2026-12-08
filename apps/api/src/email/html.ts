// The HTML part of every email, made from its plain text: the same words and
// the same link, under a small Entrisa logo. Templates stay plain text (one
// source of wording); the text part is still sent, for clients that block HTML.
import type { EmailTransport, OutgoingEmail } from './transport.ts';

const escape = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

// A PNG: many mail clients (Gmail, Outlook) do not show SVG images.
export const EMAIL_LOGO_PATH = '/brand/entrisa-logo-horizontal-light.png';

/** Escaped text, paragraphs kept, each web address a link. */
export function textToHtml(text: string, publicUrl: string): string {
  const paragraphs = text
    .split(/\n{2,}/)
    .map(
      (p) =>
        `<p style="margin:0 0 16px">${escape(p)
          .replace(
            /https?:\/\/[^\s<]+/g,
            (url) => `<a href="${url}" style="color:#0f766e;word-break:break-all">${url}</a>`,
          )
          .replace(/\n/g, '<br>')}</p>`,
    )
    .join('\n');
  const logo = escape(new URL(EMAIL_LOGO_PATH, publicUrl).toString());
  return `<!doctype html>
<html><body style="margin:0;padding:0;background:#ffffff">
<div style="max-width:560px;margin:0 auto;padding:24px 20px;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.5;color:#0f172a">
<div style="padding-bottom:20px"><img src="${logo}" width="137" height="32" alt="Entrisa" style="display:block;border:0;height:32px;width:137px"></div>
${paragraphs}
</div>
</body></html>`;
}

/** Adds the HTML part to whatever the wrapped transport sends. */
export function withBrandedHtml(transport: EmailTransport, publicUrl: string): EmailTransport {
  return {
    send: (email: OutgoingEmail) =>
      transport.send({ ...email, html: email.html ?? textToHtml(email.text, publicUrl) }),
  };
}
