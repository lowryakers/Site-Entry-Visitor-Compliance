// The public website (decision 0020): the front page and the legal documents,
// rendered on the server as plain HTML with no JavaScript, so it reads the same
// to a person, a search engine and a payment processor's reviewer.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMPANY, LEGAL_VERSIONS, type LegalDocument } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { Marked } from 'marked';

const LEGAL_DIR = fileURLToPath(new URL('../../../../legal/', import.meta.url));

export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Headings get ids, so a section can be linked to: "{#refunds}" names one
// explicitly; otherwise the id comes from the heading's words.
const markdown = new Marked({
  renderer: {
    heading({ text: raw, depth }) {
      const explicit = /\s*\{#([a-z0-9-]+)\}\s*$/.exec(raw);
      const text = explicit ? raw.slice(0, explicit.index) : raw;
      const id = explicit?.[1] ?? slug(text);
      return `<h${String(depth)} id="${id}">${escapeHtml(text)}</h${String(depth)}>\n`;
    },
  },
});

/** The words of a legal document at a version. Throws if the file is missing. */
export function legalSource(doc: LegalDocument, version = LEGAL_VERSIONS[doc]): string {
  return readFileSync(`${LEGAL_DIR}${doc}/${version}.md`, 'utf8');
}

const TITLES: Record<LegalDocument, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  dpa: 'Data Processing Addendum',
};

const STYLE = `
*{box-sizing:border-box}
body{margin:0;font-family:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;color:#0f172a;background:#fff;line-height:1.55;font-size:17px}
a{color:#0f766e}
.wrap{max-width:60rem;margin:0 auto;padding:0 1.25rem}
header.top{display:flex;flex-wrap:wrap;gap:.75rem;align-items:center;justify-content:space-between;padding:1rem 0}
.brand{font-weight:700;font-size:1.25rem;color:#0f172a;text-decoration:none}
.brand img{display:block;height:34px;width:auto}
@media(min-width:768px){.brand img{height:40px}}
nav.top a{margin-left:1rem;font-weight:600}
.hero{padding:2.5rem 0 1.5rem}
h1{font-size:clamp(2rem,6vw,3rem);line-height:1.1;margin:.2em 0}
h2{font-size:1.5rem;margin:2rem 0 .5rem}
h3{font-size:1.15rem;margin:1.25rem 0 .25rem}
.lead{font-size:1.2rem;color:#334155;max-width:42rem}
.cta{display:inline-flex;align-items:center;min-height:3rem;padding:0 1.4rem;border-radius:.75rem;background:#0f766e;color:#fff;font-weight:700;text-decoration:none}
.cta.secondary{background:#fff;color:#0f172a;border:1px solid #cbd5e1}
.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin:1.25rem 0}
.grid{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}
.card{border:1px solid #e2e8f0;border-radius:.75rem;padding:1.25rem;background:#f8fafc}
.price{font-size:2.25rem;font-weight:700}
.muted{color:#475569}
ul.checks{padding-left:1.2rem}
main.doc{max-width:46rem}
main.doc h1{font-size:2rem}
.draft{background:#fef3c7;border:1px solid #f59e0b;border-radius:.5rem;padding:.75rem 1rem}
table{border-collapse:collapse;width:100%;font-size:.95rem}
th,td{border:1px solid #e2e8f0;padding:.5rem;text-align:left;vertical-align:top}
footer.bottom{margin-top:3rem;padding:2rem 0;border-top:1px solid #e2e8f0;color:#475569;font-size:.95rem}
footer.bottom a{margin-right:1rem}
@media print{header.top nav,footer.bottom nav{display:none}}
`;

function layout(title: string, description: string, appUrl: string, body: string): string {
  const app = escapeHtml(appUrl);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/favicon-32x32.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#036E7E">
<meta name="description" content="${escapeHtml(description)}">
<style>${STYLE}</style>
</head>
<body>
<div class="wrap">
<header class="top">
  <a class="brand" href="/"><img src="/brand/entrisa-logo-horizontal-light.svg" alt="${COMPANY.product}" width="172" height="40"></a>
  <nav class="top" aria-label="Main">
    <a href="/#pricing">Pricing</a>
    <a href="${app}/login">Sign in</a>
  </nav>
</header>
${body}
<footer class="bottom">
  <p>${COMPANY.product} is a product of ${COMPANY.legalName}, ${COMPANY.place}.
  Support: <a href="mailto:${COMPANY.email}">${COMPANY.email}</a></p>
  <nav aria-label="Legal">
    <a href="/terms">Terms of Service</a>
    <a href="/privacy">Privacy Policy</a>
    <a href="/#refunds">Refund &amp; Cancellation</a>
    <a href="/dpa">Data Processing Addendum</a>
  </nav>
</footer>
</div>
</body>
</html>`;
}

export function homePage(appUrl: string): string {
  const app = escapeHtml(appUrl);
  const signup = `${app}/signup`;
  const body = `<main>
<section class="hero">
  <p class="muted">Visitor &amp; contractor compliance for food plants, warehouses and manufacturers</p>
  <h1>${COMPANY.product}: the way in, done right.</h1>
  <p class="lead">Visitors, contractors and drivers scan a QR code at your entrance and sign in on their own phone: screening questions, your site rules signed, certificate of insurance handed over. You get an audit-ready record, with nothing to install. In English and Spanish.</p>
  <div class="actions">
    <a class="cta" href="${signup}">Start free trial</a>
    <a class="cta secondary" href="#pricing">See pricing</a>
  </div>
  <p class="muted">${String(TRIAL_DAYS)}-day free trial · set up in about ten minutes · cancel any time</p>
</section>

<section aria-labelledby="who">
  <h2 id="who">Who it's for</h2>
  <div class="grid">
    <div class="card"><h3>Food, beverage and supplement plants</h3><p>Illness screening that stops entry, food-safety rules signed in the visitor's language, and the records an SQF or FDA (21 CFR 111/117) auditor asks for.</p></div>
    <div class="card"><h3>Warehouses and 3PL</h3><p>Drivers, carriers and contractors signed in at the dock or the gate, site safety rules acknowledged, and a live list of who is on site.</p></div>
    <div class="card"><h3>Manufacturing</h3><p>Contractor rules, lockout/tagout and hot-work reminders, and current insurance on file before anyone starts work.</p></div>
  </div>
</section>

<section aria-labelledby="what">
  <h2 id="what">What ${COMPANY.product} does</h2>
  <ul class="checks">
    <li><strong>QR sign-in on the visitor's own phone,</strong> or a tablet at the door. English and Spanish.</li>
    <li><strong>Screening questions</strong> that can stop entry, with your own message.</li>
    <li><strong>Agreements signed</strong> with a drawn or typed signature, and the exact wording kept.</li>
    <li><strong>Certificates of insurance</strong> collected, reused while current, and flagged when they expire.</li>
    <li><strong>Host alerts</strong> by email when someone arrives for you.</li>
    <li><strong>Who is on site now,</strong> and an evacuation roll call that works without signal.</li>
    <li><strong>Audit packet</strong> (PDF) and spreadsheet of every visit, in one tap.</li>
  </ul>
</section>

<section aria-labelledby="pricing">
  <h2 id="pricing">Pricing</h2>
  <div class="grid">
    <div class="card">
      <p class="price">$${String(PRICES.monthly)}<span class="muted" style="font-size:1rem;font-weight:400"> per location per month</span></p>
      <p>Everything included. Billed monthly.</p>
    </div>
    <div class="card">
      <p class="price">$${String(PRICES.yearly)}<span class="muted" style="font-size:1rem;font-weight:400"> per location per year</span></p>
      <p>Everything included. Two months free.</p>
    </div>
  </div>
  <p><strong>${String(TRIAL_DAYS)}-day free trial.</strong> A card is required to start; you are not charged until the trial ends, and you can cancel any time before then. Prices in US dollars, plus any tax that applies. Text-message alerts and printed badges, if offered, are the only extras.</p>
  <div class="actions"><a class="cta" href="${signup}">Start free trial</a></div>
</section>

<section aria-labelledby="refunds">
  <h2 id="refunds">Refund &amp; Cancellation</h2>
  <ul>
    <li><strong>Cancel any time</strong> from the Billing page in ${COMPANY.product}, or by emailing <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. Cancel during the free trial and you are never charged.</li>
    <li><strong>Paid subscriptions</strong> stay active until the end of the period already paid for, then stop renewing.</li>
    <li><strong>Refunds:</strong> cancel within 14 days after your first paid charge and we refund it in full on request. After that, partly used periods are not refunded, except where the law requires it or we made a billing mistake.</li>
    <li><strong>Your records:</strong> you can sign in and download them for 30 days after your subscription ends; then they are deleted.</li>
  </ul>
  <p>Full terms: <a href="/terms#refunds">Terms of Service, section 4</a>.</p>
</section>

<section aria-labelledby="contact">
  <h2 id="contact">Questions?</h2>
  <p>Email <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. We reply within two business days.</p>
</section>
</main>`;
  return layout(
    `${COMPANY.product}: visitor and contractor sign-in for plants and warehouses`,
    `QR sign-in for visitors, contractors and drivers, with screening, signed site rules and certificates of insurance. $${String(PRICES.monthly)} per location per month, ${String(TRIAL_DAYS)}-day free trial.`,
    appUrl,
    body,
  );
}

export function legalPage(doc: LegalDocument, appUrl: string): string {
  const html = markdown.parse(legalSource(doc), { async: false });
  const body = `<main class="doc">${html.replace(
    /<p><strong>(Version [^<]*pending attorney review\.)<\/strong>/,
    '<p class="draft"><strong>$1</strong>',
  )}</main>`;
  return layout(
    `${TITLES[doc]} · ${COMPANY.product}`,
    `${COMPANY.product} ${TITLES[doc]}.`,
    appUrl,
    body,
  );
}
