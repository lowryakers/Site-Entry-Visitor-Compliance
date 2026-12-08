// The front page (decision 0020, look in decision 0024): server-rendered HTML
// with no JavaScript. Its own CSS goes after the shared rules in layout().
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, layout } from './pages.ts';

const HOME_STYLE = `
.hero{padding:2.5rem 0 1.5rem}
h1{font-size:clamp(2rem,6vw,3rem);line-height:1.1;margin:.2em 0}
h2{font-size:1.5rem;margin:2rem 0 .5rem}
h3{font-size:1.15rem;margin:1.25rem 0 .25rem}
.lead{font-size:1.2rem;color:var(--muted);max-width:42rem}
.cta.secondary{background:#fff;color:var(--ink);border:1px solid var(--line)}
.actions{display:flex;flex-wrap:wrap;gap:.75rem;margin:1.25rem 0}
.grid{display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr))}
.card{border:1px solid var(--line);border-radius:.75rem;padding:1.25rem;background:#fff}
.price{font-size:2.25rem;font-weight:700}
.muted{color:var(--muted)}
ol.steps{list-style:none;padding:0;margin:0;display:grid;gap:1rem;grid-template-columns:repeat(auto-fit,minmax(15rem,1fr));counter-reset:step}
ol.steps li{counter-increment:step;border:1px solid var(--line);border-radius:.75rem;padding:1.25rem;background:#fff}
ol.steps li::before{content:counter(step);display:inline-flex;align-items:center;justify-content:center;width:2rem;height:2rem;border-radius:999px;background:var(--teal);color:#fff;font-weight:700;margin-bottom:.5rem}
ol.steps h3{margin-top:0}
.card.recommended{border:2px solid var(--teal)}
.badge{font-size:.9rem;font-weight:700;color:var(--teal-700);margin:0}
details.faq{border-bottom:1px solid var(--line)}
details.faq summary{cursor:pointer;font-weight:600;min-height:3rem;display:flex;align-items:center;gap:.6rem;list-style:none}
details.faq summary::-webkit-details-marker{display:none}
details.faq summary::before{content:'+';color:var(--teal);font-weight:700;width:1rem}
details.faq[open] summary::before{content:'\u2212'}
details.faq p{margin:0 0 1rem}
ul.checks{padding-left:1.2rem}
main.wrap{padding-bottom:4rem}
`;

// The yearly plan against twelve monthly payments: what it saves, and what it
// comes to a month. Worked out from the prices, never typed in.
const YEARLY_SAVING = PRICES.monthly * 12 - PRICES.yearly;
const YEARLY_PER_MONTH = (PRICES.yearly / 12).toFixed(2);

export function homePage(appUrl: string): string {
  const app = escapeHtml(appUrl);
  const signup = `${app}/signup`;
  const body = `<main class="wrap">
<section class="hero">
  <p class="muted">Visitor &amp; contractor compliance for food plants, warehouses and manufacturers</p>
  <h1>Visitor and contractor sign-in for plants and warehouses</h1>
  <p class="lead">Visitors scan a QR code and, on their own phone, answer your screening questions, sign your site rules and hand over their certificate of insurance. You get an audit-ready record in English and Spanish, with nothing to install.</p>
  <div class="actions">
    <a class="cta" href="${signup}">Start free trial</a>
    <a class="cta secondary" href="#pricing">See pricing</a>
  </div>
  <p class="muted">${String(TRIAL_DAYS)}-day free trial · card required, not charged until the trial ends · cancel any time</p>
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
  <h2 id="what">How it works</h2>
  <ol class="steps">
    <li><h3>Scan</h3><p>Visitors scan the QR code at your gate or dock, or use a tablet at the door.</p></li>
    <li><h3>Sign</h3><p>Screening questions, your rules signed in English or Spanish, certificate of insurance.</p></li>
    <li><h3>Know who's on site</h3><p>Live list, evacuation roll call that works without signal, audit packet in one tap.</p></li>
  </ol>
  <h3>In detail</h3>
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
    <div class="card recommended">
      <p class="badge">Save $${String(YEARLY_SAVING)} a year (two months free)</p>
      <p class="price">$${String(PRICES.yearly)}<span class="muted" style="font-size:1rem;font-weight:400"> per location per year</span></p>
      <p class="muted">That's $${YEARLY_PER_MONTH} a month, billed yearly</p>
      <p>Everything included. Two months free.</p>
    </div>
  </div>
  <p><strong>${String(TRIAL_DAYS)}-day free trial.</strong> A card is required to start; you are not charged until the trial ends, and you can cancel any time before then. Prices in US dollars, plus any tax that applies. Text-message alerts and printed badges, if offered, are the only extras.</p>
  <div class="actions"><a class="cta" href="${signup}">Start free trial</a></div>
</section>

<section aria-labelledby="faq">
  <h2 id="faq">Questions before you start</h2>
  <details class="faq"><summary>Do I need a card for the trial?</summary><p>Yes. A card is required to start the ${String(TRIAL_DAYS)}-day free trial.</p></details>
  <details class="faq"><summary>When am I charged?</summary><p>Not until the trial ends, and not at all if you cancel before then. After that, each month or year until you cancel.</p></details>
  <details class="faq"><summary>How do I cancel?</summary><p>From the Billing page in ${COMPANY.product}, or by emailing <a href="mailto:${COMPANY.email}">${COMPANY.email}</a>. Cancel during the free trial and you are never charged.</p></details>
  <details class="faq"><summary>Can I get a refund?</summary><p>Cancel within 14 days after your first paid charge and we refund it in full on request. See <a href="#refunds">Refund &amp; Cancellation</a>.</p></details>
  <details class="faq"><summary>What happens to my records if I cancel?</summary><p>You can sign in and download them for 30 days after your subscription ends; then they are deleted.</p></details>
  <details class="faq"><summary>Does it work in Spanish?</summary><p>Yes. ${COMPANY.product} works in English and Spanish, and your rules can be signed in either.</p></details>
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

<section aria-labelledby="data">
  <h2 id="data">Your data</h2>
  <ul>
    <li><strong>Visit records and signed agreements</strong> are kept for the period each site chooses, from 1 to 7 years (2 years unless the site changes it). Every night, records older than that are deleted.</li>
    <li><strong>When a customer cancels,</strong> the site's staff can sign in and export its records for 30 days after the subscription ends. Then all of the site's data is deleted.</li>
    <li><strong>ID photos:</strong> ${COMPANY.product} does not collect them.</li>
    <li>The details are in the <a href="/privacy">Privacy Policy</a> and the <a href="/dpa">Data Processing Addendum</a>.</li>
  </ul>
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
    HOME_STYLE,
  );
}
