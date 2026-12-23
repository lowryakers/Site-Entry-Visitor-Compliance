// Where "Visitor sign-in by Entrisa" leads (decision 0097): a short page for a
// visitor who just signed in somewhere and wonders about it for their own site.
// It says nothing about the site they came from (it cannot know it) and nothing
// about referrals. English, like the rest of the site. Kept out of search
// (noindex) and out of the sitemap, /llms.txt and the footer.
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { escapeHtml, layout } from './pages.ts';
import { FOR_YOUR_SITE_PATH } from './registry.ts';

const product = COMPANY.product;

const STYLE = `
.fys{max-width:640px}
.fys .lead{font-size:1.2rem}
.fys .price{font-weight:600}
.fys .actions{display:flex;flex-wrap:wrap;gap:12px;margin:2rem 0 0}
.fys .cta.ghost{background:#fff;color:var(--teal-700);box-shadow:0 0 0 2px var(--teal) inset}
.fys .cta.ghost:hover{background:var(--mint-100)}
`;

export function forYourSitePage(appUrl: string, demo = false, scheduling = false): string {
  const app = appUrl.replace(/\/+$/, '');
  const signup = `${app}/signup?from=${encodeURIComponent(FOR_YOUR_SITE_PATH.slice(1))}`;
  const body = `<main class="doc fys">
<h1>Want this at your site?</h1>
<p class="lead">You just signed in with ${escapeHtml(product)}. Visitors, contractors and drivers scan a QR code and sign in on their own phone: details, your site’s questions, the agreements they sign, and documents like a certificate of insurance.</p>
<p>Staff see who is on site, and you can export the records when an auditor asks.</p>
<p class="price">$${String(PRICES.monthly)} per location per month, or $${String(PRICES.yearly)} per location per year. ${String(TRIAL_DAYS)}-day free trial.</p>
<div class="actions"><a class="cta" href="${escapeHtml(signup)}">Start a free trial</a><a class="cta ghost" href="/quickstart">See how it works</a></div>
</main>`;
  return layout(
    `Visitor sign-in for your site | ${product}`,
    `${product} is visitor, contractor and driver sign-in on the visitor's own phone, for small plants, warehouses and job sites.`,
    appUrl,
    body,
    STYLE,
    { path: FOR_YOUR_SITE_PATH, demo, scheduling, signupFrom: 'for-your-site', noindex: true },
  );
}
