// The public website (decision 0020): the front page and the legal documents,
// rendered on the server as plain HTML with no JavaScript, so it reads the same
// to a person, a search engine and a payment processor's reviewer.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { COMPANY, LEGAL_VERSIONS, type LegalDocument } from '@app/shared/legal';
import { type PlanName, PLANS, PRICES } from '@app/shared/plans';
import { Marked, Renderer } from 'marked';
import {
  LEGAL_TITLES,
  type PageGroup,
  PUBLIC_PAGES,
  type PublicPage,
  publicPage,
  publicPagesFor,
} from './registry.ts';
import { tryEn } from './try.ts';

const LEGAL_DIR = fileURLToPath(new URL('../../../../legal/', import.meta.url));

export const escapeHtml = (s: string) =>
  s.replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c,
  );

/** The public website's own address (decision 0034): canonical links and share
 * cards name it, never the app's address. */
export const WEBSITE = COMPANY.website.replace(/\/+$/, '');
/** The 1200×630 share card (Open Graph and Twitter). */
export const SHARE_IMAGE = `${WEBSITE}/brand/og-entrisa-v4.png`;

/**
 * Structured data for search engines, as one JSON-LD block in the head. It is
 * data, not a script that runs: "<" is escaped so the text can never close
 * the tag early.
 */
const jsonLdBlock = (data: unknown) =>
  `<script type="application/ld+json">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>\n`;

/** A schema.org node, as it goes into a page's JSON-LD graph. */
export type JsonLdNode = Record<string, unknown>;

/** What a public page tells search engines and share previews. */
export interface PageMeta {
  /** The page's path on the website ("/", "/terms"): its canonical address. A
   * page without one (the 404) gets no canonical link and no structured data. */
  path?: string;
  /** The page's own schema.org nodes (decision 0054). layout() puts them in the
   * page's one JSON-LD block, after the Organization (every page) and, on every
   * page but the front page, the WebPage and its BreadcrumbList. */
  jsonLd?: readonly JsonLdNode[];
  /** The page's language. English unless said (decision 0063: the cost guide is
   * the first page served in Spanish too). */
  lang?: Lang;
  /** The same page in each language, by path: reciprocal hreflang links, with
   * x-default the English one. */
  alternates?: Readonly<Record<Lang, string>>;
  /** An About page (decision 0107): its WebPage is typed AboutPage, with the
   * Organization as its mainEntity. */
  about?: boolean;
}

/** The languages a public page can be served in. */
export type Lang = 'en' | 'es';

/** Entrisa's own listings elsewhere, as the Organization's sameAs (decision
 * 0107). Only profiles confirmed to be Entrisa's (the OpenAEO audit, December
 * 18, 2026), each https. Adding one is one line here. */
export const SAME_AS: readonly string[] = [
  'https://www.g2.com/products/entrisa/reviews',
  'https://www.capterra.com/p/10315570/Entrisa/',
  'https://www.softwareadvice.com/product/823107-Entrisa/',
  // GetApp: add it once its getapp.com address is confirmed. Only getapp.ca and
  // getapp.co.uk were confirmed, and those redirect or vary by country.
  // No LinkedIn, Crunchbase, Product Hunt, X or GitHub: none is verified yet.
];

/** The company, as every page's structured data names it (decision 0054). */
export const ORGANIZATION_ID = `${WEBSITE}/#organization`;
export const organization = (): JsonLdNode => ({
  '@type': 'Organization',
  '@id': ORGANIZATION_ID,
  name: COMPANY.legalName,
  brand: { '@type': 'Brand', name: COMPANY.product },
  url: WEBSITE,
  logo: `${WEBSITE}/brand/entrisa-logo-horizontal-teal-v2.png`,
  email: COMPANY.email,
  sameAs: [...SAME_AS],
});

const OFFER_TERMS: Record<PlanName, { unitCode: string; name: string }> = {
  monthly: { unitCode: 'MON', name: 'Monthly, per location' },
  yearly: { unitCode: 'ANN', name: 'Yearly, per location' },
};

/**
 * The product, with one Offer per plan, per location, at PRICES in US dollars
 * (decision 0043). For any page that describes the product as a whole; no
 * ratings or reviews, since there are none to show.
 */
export const softwareApplication = (): JsonLdNode => ({
  '@type': 'SoftwareApplication',
  name: COMPANY.product,
  applicationCategory: 'BusinessApplication',
  operatingSystem: 'Web',
  inLanguage: ['en', 'es'],
  url: WEBSITE,
  publisher: { '@id': ORGANIZATION_ID },
  offers: PLANS.map((plan) => ({
    '@type': 'Offer',
    name: OFFER_TERMS[plan].name,
    price: String(PRICES[plan]),
    priceCurrency: 'USD',
    priceSpecification: {
      '@type': 'UnitPriceSpecification',
      price: String(PRICES[plan]),
      priceCurrency: 'USD',
      unitCode: OFFER_TERMS[plan].unitCode,
      referenceQuantity: { '@type': 'QuantitativeValue', value: 1, unitText: 'location' },
    },
  })),
});

/** The new words the footer and the front page's guides row show. English is
 * served (decision 0043); the Spanish waits for the /es site. */
export const SITE_TEXT = {
  home: { en: 'Home', es: 'Inicio' }, // es: needs a native read
  product: { en: 'Product', es: 'Producto' }, // es: needs a native read
  solutions: { en: 'Solutions', es: 'Soluciones' }, // es: needs a native read
  compare: { en: 'Compare', es: 'Comparar' }, // es: needs a native read
  tools: { en: 'Free tools', es: 'Herramientas gratuitas' }, // es: needs a native read
  guidesRow: { en: 'Guides and free tools', es: 'Guías y herramientas gratuitas' }, // es: needs a native read
  // The header's words, served in Spanish on a Spanish page (decision 0063).
  pricing: { en: 'Pricing', es: 'Precios' }, // es: needs a native read
  signIn: { en: 'Sign in', es: 'Iniciar sesión' }, // es: needs a native read
  startTrial: { en: 'Start free trial', es: 'Comenzar prueba gratis' }, // es: needs a native read
  main: { en: 'Main', es: 'Principal' }, // es: needs a native read
  menu: { en: 'Menu', es: 'Menú' }, // es: needs a native read
  // The phone menu's row to the front page's video ("See how it works").
  howItWorks: { en: 'How it works', es: 'Cómo funciona' }, // es: needs a native read
} as const satisfies Record<string, { en: string; es: string }>;

/** A page's whole graph: the Organization everywhere; the WebPage and "Home >
 * page" breadcrumb on every page but the front page; then the page's own. */
function structuredData(
  path: string,
  title: string,
  own: readonly JsonLdNode[],
  lang: Lang = 'en',
  about = false,
) {
  const url = `${WEBSITE}${path}`;
  const inner: JsonLdNode[] =
    path === '/'
      ? []
      : [
          {
            '@type': about ? 'AboutPage' : 'WebPage',
            '@id': `${url}#webpage`,
            url,
            name: title,
            inLanguage: lang,
            isPartOf: { '@type': 'WebSite', url: `${WEBSITE}/`, name: COMPANY.product },
            publisher: { '@id': ORGANIZATION_ID },
            ...(about ? { mainEntity: { '@id': ORGANIZATION_ID } } : {}),
            breadcrumb: { '@id': `${url}#breadcrumb` },
          },
          {
            '@type': 'BreadcrumbList',
            '@id': `${url}#breadcrumb`,
            itemListElement: [
              {
                '@type': 'ListItem',
                position: 1,
                name: SITE_TEXT.home[lang],
                item: `${WEBSITE}/`,
              },
              {
                '@type': 'ListItem',
                position: 2,
                name: publicPage(path)?.title ?? title.replace(/ \| [^|]+$/, ''),
                item: url,
              },
            ],
          },
        ];
  return { '@context': 'https://schema.org', '@graph': [organization(), ...inner, ...own] };
}

/** The footer's link groups, in order: each a <nav> that shows only when the
 * registry has footer rows for it. Help sits with Product; the legal links are
 * the reviewed footer, written out below. */
const FOOTER_GROUPS: readonly { label: keyof typeof SITE_TEXT; groups: readonly PageGroup[] }[] = [
  { label: 'product', groups: ['product', 'help'] },
  { label: 'solutions', groups: ['solutions'] },
  { label: 'compare', groups: ['compare'] },
  { label: 'tools', groups: ['tools'] },
];

/** The public site's logo and mark: the teal-tile logo v2 (docs/brand/BRAND-GUIDE.md). */
export const SITE_LOGO = '/brand/entrisa-logo-horizontal-teal-v2.svg';
export const SITE_MARK = '/brand/entrisa-mark-teal-v2.svg';
/** The dark footer's logo: the no-tile mark for dark backgrounds, white bars and
 * a Sunset Orange arrowhead, with the white wordmark (logo v2; it replaces the
 * Sunset Orange mark of decision 0115). In print the footer has no background,
 * so the no-tile logo for light backgrounds takes its place.
 * test/invariants/contrast.test.ts reads the colours of both from the files. */
export const FOOTER_LOGO = '/brand/entrisa-logo-horizontal-none-dark-v2.svg';
export const FOOTER_LOGO_PRINT = '/brand/entrisa-logo-horizontal-none-v2.svg';
/** The plant and loading dock panorama under every public page's footer, and
 * the QR to /try beside the footer logo. Versioned by name: cached a year. */
export const FOOTER_ART = '/brand/footer-plant-panorama-v1.webp';
export const FOOTER_QR = '/brand/footer-qr-try-v1.svg';
/** The live demo's way in beside the footer logo, while the demo is on: the QR
 * badge on a desktop, a pill on a phone. Each is named by its own words; the
 * QR's image is decoration (alt=""), its link says where it goes. The pill's
 * Sunset Orange arrow is a drawing, not text: --accent-on-dark is never
 * normal-size text (decision 0114). */
const FOOTER_DEMO =
  `<a class="foot-qr" href="/try"><img class="foot-qr-img" src="${FOOTER_QR}" alt="" width="78" height="78" loading="lazy" decoding="async">` +
  `<span class="foot-qr-t"><span class="foot-qr-k">${tryEn('footerLink')}</span> <span class="foot-qr-h">${tryEn('button2')} <br>${tryEn('footerQrLine2')}</span></span></a>` +
  `<a class="foot-try-m" href="/try">${tryEn('button2')} <svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 8h10M9 4l4 4-4 4"/></svg></a>`;

/** The footer's links: the registry's footer rows under their groups. Give it
 * publicPagesFor(flags), so a switched page (the dock page) is listed exactly
 * while it is served. */
export function footerNav(demo: boolean, pages: readonly PublicPage[] = PUBLIC_PAGES): string {
  const navs = FOOTER_GROUPS.map(({ label, groups }) => {
    const links = groups.flatMap((group) =>
      pages
        .filter((page) => page.footer && page.group === group)
        .map((page) => `<li><a href="${escapeHtml(page.path)}">${escapeHtml(page.title)}</a></li>`),
    );
    // The live demo (decision 0049) leads the Product links while it is on.
    if (label === 'product' && demo)
      links.unshift(`<li><a href="/try">${tryEn('footerLink')}</a></li>`);
    if (links.length === 0) return '';
    const name = SITE_TEXT[label].en;
    return `<nav aria-label="${name}"><p class="foot-h" aria-hidden="true">${name}</p><ul>${links.join('')}</ul></nav>`;
  }).filter(Boolean);
  return `<div class="footnav">${navs.join('')}</div>`;
}

/** The front page's "Guides and free tools" row: the registry's 'tools' and
 * 'solutions' pages, or nothing while there are none. */
export function guidesRow(registry: readonly PublicPage[] = PUBLIC_PAGES): string {
  const pages = registry.filter((page) => page.group === 'tools' || page.group === 'solutions');
  if (pages.length === 0) return '';
  return `<section class="guides-row" aria-labelledby="guides-row-h">
  <div class="wrap">
    <h2 id="guides-row-h">${SITE_TEXT.guidesRow.en}</h2>
    <ul>${pages.map((page) => `<li><a href="${escapeHtml(page.path)}">${escapeHtml(page.title)}</a></li>`).join('')}</ul>
  </div>
</section>`;
}

/** The guides row's rules, for the front page's style while the row shows. */
export const GUIDES_ROW_STYLE = `
.guides-row{background:var(--paper-2);border-top:1px solid var(--line);padding:28px 0}
.guides-row h2{font:600 15px/1.3 var(--sans);letter-spacing:.06em;text-transform:uppercase;color:var(--muted);margin:0 0 10px}
.guides-row ul{list-style:none;margin:0;padding:0;display:flex;flex-wrap:wrap;gap:4px 28px}
.guides-row a{display:inline-flex;align-items:center;min-height:44px;font-weight:600;text-underline-offset:3px}
`;

const slug = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');

// Headings get ids, so a section can be linked to: "{#refunds}" names one
// explicitly; otherwise the id comes from the heading's words.
// A table sits in its own scrolling box, named by the heading above it, so on
// the narrowest phones the table scrolls sideways and the page does not; cells
// break only between words (Lowry, Dec 14). The box can be focused, so it can
// be scrolled from a keyboard (WCAG 2.1.1).
let lastHeadingId = '';
const markdown = new Marked({
  renderer: {
    heading({ text: raw, depth }) {
      const explicit = /\s*\{#([a-z0-9-]+)\}\s*$/.exec(raw);
      const text = explicit ? raw.slice(0, explicit.index) : raw;
      const id = explicit?.[1] ?? slug(text);
      lastHeadingId = id;
      return `<h${String(depth)} id="${id}">${escapeHtml(text)}</h${String(depth)}>\n`;
    },
    table(token) {
      const table = new Renderer().table.call(this, token);
      const name = lastHeadingId ? `aria-labelledby="${lastHeadingId}"` : 'aria-label="Table"';
      return `<div class="table-scroll" role="region" ${name} tabindex="0">\n${table}</div>\n`;
    },
  },
});

/** The words of a legal document at a version. Throws if the file is missing. */
export function legalSource(doc: LegalDocument, version = LEGAL_VERSIONS[doc]): string {
  return readFileSync(`${LEGAL_DIR}${doc}/${version}.md`, 'utf8');
}

/** The ids of a legal document's numbered sections ("## 4. Refunds… {#refunds}"),
 * as its page renders them, by number, so another page can link to a section. */
export function legalSectionIds(
  doc: LegalDocument,
  version = LEGAL_VERSIONS[doc],
): Map<number, string> {
  const ids = new Map<number, string>();
  for (const m of legalSource(doc, version).matchAll(/^## (\d+)\.\s+(.+)$/gm)) {
    const raw = `${m[1] ?? ''}. ${m[2] ?? ''}`;
    const explicit = /\s*\{#([a-z0-9-]+)\}\s*$/.exec(raw);
    ids.set(Number(m[1]), explicit?.[1] ?? slug(raw));
  }
  return ids;
}

/** What each document covers, for search results and share cards. */
const DESCRIPTIONS: Record<LegalDocument, string> = {
  terms: `${COMPANY.product}'s Terms of Service: your account, price, free trial and billing, refunds and cancellation, your data, and acceptable use.`,
  privacy: `How ${COMPANY.product} handles site owners' and visitors' information: what it holds, how it is used and kept, subprocessors, security and your choices.`,
  dpa: `${COMPANY.product}'s Data Processing Addendum: roles and scope, the processor's and the customer's commitments for visitor data, and its term.`,
};

// Shared by every public page: colours, type (Bricolage Grotesque for headings,
// self-hosted from /brand/fonts; the system sans for text), the sticky header,
// the dark footer band and the legal documents. The front page adds its own
// rules (home.ts), so nothing here is written for one section of it.
const BASE_STYLE = `
@font-face{font-family:'Bricolage Grotesque';src:url('/brand/fonts/bricolage-grotesque-display-v1.woff2') format('woff2');font-weight:200 800;font-style:normal;font-display:swap}
:root{
  /* The palette (Deep Teal, Soft Warm White, Sunset Orange): every colour of
     the public site reads from this block, so it can be swapped in one place.
     Contrast: decision 0114 and test/unit/site-contrast.test.ts. */
  --teal:#0B3B3C;--teal-700:#082D2E;--teal-900:#062122;--stage-light:#135557;
  --paper:#F6F4EF;--paper-2:#ECE9E0;--line:#DAD5C9;--glass:rgba(246,244,239,.94);
  --ink:#0B3B3C;--text:#0B3B3C;--ink-2:#134A4C;--muted:#3D5758;
  /* --accent: white text on it, and display text on paper. --accent-on-dark:
     display text and marks on the dark teal only, never normal-size text. */
  --accent:#C84314;--accent-700:#A8370F;--accent-on-dark:#FF6B35;--accent-tint:#F9ECE4;--accent-border:#EED5C7;
  --mint-100:#DDF5F0;--amber:#F3B63F;
  --display:'Bricolage Grotesque',ui-sans-serif,system-ui,sans-serif;--sans:ui-sans-serif,system-ui,-apple-system,'Segoe UI',Roboto,sans-serif;--r-lg:36px;
  --shadow:0 1px 2px rgba(11,59,60,.06),0 12px 32px -8px rgba(11,59,60,.22);
  /* The hero's backdrop, and the lift of its phone (product previews). */
  --glow:radial-gradient(120% 80% at 80% 0%,rgba(255,107,53,.18),transparent 55%);
  --stage:linear-gradient(160deg,var(--stage-light) 0%,var(--teal) 48%,var(--teal-900) 120%);
  --dots:radial-gradient(rgba(255,255,255,.18) 1.4px,transparent 1.6px);
  --lift:0 2px 4px rgba(0,0,0,.18),0 40px 80px -24px rgba(0,0,0,.55);
  /* Motion tokens (decision 0114, addendum 2026-12-29). */
  --ease-out:cubic-bezier(0.22,1,0.36,1);--ease-spring:cubic-bezier(0.34,1.4,0.64,1);--ease-io:cubic-bezier(0.4,0,0.2,1);
  --dur-fast:160ms;--dur-base:320ms;--dur-slow:580ms;--dist-reveal:14px;
  --dur-reveal:780ms;--dist-reveal-lg:30px;--ease-reveal:cubic-bezier(0.33,0,0.2,1);--ease-sig:cubic-bezier(0.45,0.05,0.35,1);--dur-faq:400ms;
}
*{box-sizing:border-box}
html{scroll-padding-top:84px}
body{margin:0;font-family:var(--sans);color:var(--text);background:var(--paper);line-height:1.55;font-size:17px;-webkit-font-smoothing:antialiased}
a{color:var(--teal-700)}
img,svg{max-width:100%}
.wrap{max-width:1240px;margin:0 auto;padding:0 32px}
:focus-visible{outline:3px solid var(--ink);outline-offset:3px;border-radius:6px}
.foot :focus-visible{outline-color:var(--amber)}
.cta:focus-visible,nav.top a.cta:focus-visible{box-shadow:0 0 0 3px #fff}
header.top{position:sticky;top:0;z-index:20;background:var(--paper);border-bottom:1px solid rgba(11,31,42,.06)}
header.top .wrap{display:flex;flex-wrap:wrap;align-items:center;justify-content:space-between;gap:8px 12px;min-height:72px;padding-top:8px;padding-bottom:8px}
/* The logo link is a full touch target (44px tall, WCAG 2.5.5 / Apple HIG); the logo keeps its size. */
.brand{display:inline-flex;flex:none;align-items:center;min-height:44px}
.brand img{display:block;height:34px;width:auto}
nav.top{display:flex;align-items:center;gap:6px}
nav.top a{font-weight:600;font-size:16px;color:var(--ink);text-decoration:none;padding:10px 14px;border-radius:999px;min-height:44px;display:inline-flex;align-items:center;white-space:nowrap}
nav.top a:hover{background-color:rgba(11,31,42,.06)}
nav.top a:active{background-color:rgba(11,31,42,.12)}
.cta{display:inline-flex;align-items:center;justify-content:center;min-height:48px;padding:0 24px;border:0;border-radius:999px;background:var(--accent);color:#fff;font:700 17px/1 var(--sans);text-decoration:none;cursor:pointer}
.cta:hover{background-color:var(--accent-700)}
.cta:active{background-color:var(--accent-700)}
nav.top a.cta{background:var(--accent);color:#fff;padding:0 20px;margin-left:6px;font-size:16px}
nav.top a.cta:hover{background-color:var(--accent-700)}
nav.top a.cta:active{background-color:var(--accent-700)}
/* How it works joins the wide header from 1024px, where it fits on one row in
   both languages; under that the header is as it was. */
@media (max-width:1023px){nav.top a.how{display:none}}
main.doc{max-width:calc(36rem + 64px);margin:0 auto;padding:48px 32px 96px}
main.doc h1{font:500 clamp(34px,5vw,48px)/1.1 var(--display);letter-spacing:-.015em;margin:0 0 24px}
main.doc h2{font-size:1.5rem;line-height:1.25;margin:2.5rem 0 .5rem}
main.doc h3{font-size:1.15rem;margin:1.5rem 0 .25rem}
main.doc p,main.doc li{text-wrap:pretty}
table{border-collapse:collapse;width:100%;font-size:.95rem;background:#fff}
th,td{border:1px solid var(--line);padding:.5rem;text-align:left;vertical-align:top;overflow-wrap:normal;word-break:normal;hyphens:manual}
.table-scroll{overflow-x:auto;margin:1rem 0}
.foot{background:var(--ink);border-top:1px solid rgba(255,255,255,.1);overflow:hidden}
.footlogo{max-width:1240px;margin:0 auto;padding:56px 32px 0;display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px 24px}
.footlogo img{display:block;height:30px;width:auto}
.footlogo .foot-logo-print{display:none}
/* The live demo's way in beside the footer logo: a QR badge on a desktop, a
   pill on a phone (720px and under), both to /try, both while the demo is on. */
.foot-qr{display:inline-flex;align-items:center;gap:14px;padding:10px 16px 10px 10px;border:1px solid rgba(246,244,239,.16);border-radius:16px;background:rgba(6,33,34,.28);text-decoration:none;color:#F6F4EF}
.foot-qr:hover{border-color:rgba(246,244,239,.42)}
.footlogo .foot-qr-img{width:78px;height:78px;border-radius:8px}
.foot-qr-t{display:flex;flex-direction:column;gap:4px}
.foot-qr-k{color:#F6F4EF;font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.foot-qr-h{color:#F6F4EF;font-size:16px;font-weight:600;line-height:1.25}
.foot-try-m{display:none;align-items:center;gap:8px;min-height:44px;padding:0 16px;border-radius:999px;border:1px solid rgba(246,244,239,.38);color:#F6F4EF;font-weight:650;font-size:15.5px;text-decoration:none}
.foot-try-m:hover{border-color:rgba(246,244,239,.7)}
.foot-try-m svg{flex:none;color:#FF6B35}
/* Four even columns across the content width; two by two on a tablet; one on a phone. */
.footnav{max-width:1240px;margin:0 auto;padding:28px 32px 0;display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:28px 32px}
.footnav nav{min-width:0}
.foot-h{margin:0 0 4px;color:#B7C7CE;font-size:13px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
.footnav ul{list-style:none;margin:0;padding:0}
.footnav a{display:inline-flex;align-items:center;min-height:44px;color:#E6EEF1;font-weight:600;text-decoration:none;text-underline-offset:3px}
footer.bottom{display:grid;grid-template-columns:1fr auto;gap:28px 48px;align-items:start;color:#B7C7CE;font-size:15.5px;padding:28px max(32px,calc((100% - 1240px)/2 + 32px)) 8px}
footer.bottom p{margin:0;max-width:34rem;line-height:1.6}
footer.bottom a{color:#fff;text-underline-offset:3px}
footer.bottom nav{display:flex;flex-wrap:wrap;gap:10px 28px;justify-content:flex-end}
footer.bottom nav a{text-decoration:none;font-weight:600;color:#E6EEF1;min-height:24px}
/* The plant and loading dock panorama under the footer: decoration, its top
   faded into the band's Deep Teal so no edge shows. */
.foot-art{position:relative;margin-top:0;background:var(--ink);line-height:0;height:clamp(260px,36vw,520px);overflow:hidden}
.foot-art img{display:block;width:100%;height:100%;object-fit:cover;object-position:center bottom;-webkit-mask-image:linear-gradient(to bottom,transparent 0%,black 35%);mask-image:linear-gradient(to bottom,transparent 0%,black 35%)}
@media (max-width:1100px){.footnav{grid-template-columns:repeat(2,minmax(0,1fr))}}
@media (max-width:560px){.footnav{grid-template-columns:minmax(0,1fr)}.foot-art{margin-top:8px;height:168px}}
@media (max-width:720px){
  body{font-size:16.5px}
  .wrap{padding:0 20px}
  header.top .wrap{min-height:64px;column-gap:8px}
  .brand img{height:28px}
  main.doc{padding:32px 20px 72px}
  .footlogo{padding:48px 20px 0;flex-direction:column;align-items:flex-start;gap:18px}
  .foot-qr{display:none}
  .foot-try-m{display:inline-flex}
  .footnav{padding:24px 20px 0;column-gap:24px}
  footer.bottom{grid-template-columns:1fr;padding-left:20px;padding-right:20px;padding-bottom:4px}
  footer.bottom nav{justify-content:flex-start}
}
details.menu{display:none}
/* Phones and portrait tablets (820px and under, decision 0117): the Entrisa logo
   (mark and wordmark) and the menu button, nothing else. The menu holds Start
   free trial first, then the demo while it is on, then How it works, Pricing
   and Sign in. */
@media (max-width:820px){
  header.top nav.top{display:none}
  header.top .wrap{flex-wrap:nowrap}
  details.menu{display:block;margin-left:auto}
  .menu-btn{list-style:none;display:inline-flex;align-items:center;justify-content:center;width:44px;height:44px;border-radius:999px;border:1px solid var(--line);background:#fff;color:var(--ink);cursor:pointer}
  .menu-btn::-webkit-details-marker{display:none}
  .menu-btn::marker{content:''}
  details.menu[open] .menu-btn{background:var(--paper-2)}
  .menu-btn .i-close{display:none}
  details.menu[open] .menu-btn .i-open{display:none}
  details.menu[open] .menu-btn .i-close{display:inline}
  .menu-panel{position:absolute;left:0;right:0;top:100%;background:var(--paper);border-bottom:1px solid var(--line);box-shadow:0 18px 32px -16px rgba(11,31,42,.28);padding:12px 20px 20px}
  .menu-panel nav{display:grid;gap:10px}
  .menu-panel a.menu-cta{min-height:60px;font-size:20px}
  .menu-panel a.menu-row{display:flex;align-items:center;justify-content:space-between;min-height:60px;padding:0 22px;border-radius:18px;background:#fff;border:1px solid var(--line);color:var(--ink);text-decoration:none;font:500 24px/1 var(--display);letter-spacing:-.015em}
  .menu-panel a.menu-row:hover{background:var(--paper-2)}
  .menu-panel a.menu-row:active{background:var(--line)}
  .menu-panel a.menu-row::after{content:'';width:9px;height:9px;border-top:2px solid var(--teal);border-right:2px solid var(--teal);transform:rotate(45deg)}
  /* Closing (menu-v3.js): the panel fades out and lifts 8px, and lets taps
     through (the script drops them); the button already shows the menu icon. */
  details.menu.menu-closing .menu-panel{opacity:0;transform:translateY(-8px);transition:opacity .22s ease-out,transform .22s ease-out;pointer-events:none}
  details.menu.menu-closing .menu-btn{background:#fff}
  details.menu.menu-closing .menu-btn .i-open{display:inline}
  details.menu.menu-closing .menu-btn .i-close{display:none}
  /* <details> stays open after an anchor jump; land the target below the open panel. */
  html:has(details.menu[open]){scroll-padding-top:386px}
  html:has(header.top.has-demo details.menu[open]){scroll-padding-top:456px}
}
/* Interactions (decision 0114, addendum 2026-12-29), CSS only: link underlines
   draw, buttons lift and press, the menu drops open; no fades. */
nav.top a:not(.cta),.footnav a,footer.bottom nav a{background-image:linear-gradient(currentColor,currentColor);background-repeat:no-repeat;background-size:0 1.5px;background-position:0 calc(50% + .72em)}
nav.top a:not(.cta){background-position:14px calc(50% + .72em)}
:is(.footnav a,footer.bottom nav a):focus-visible{background-size:100% 1.5px}
nav.top a:not(.cta):focus-visible{background-size:calc(100% - 28px) 1.5px}
@media (hover:hover){
  :is(.footnav a,footer.bottom nav a):hover{background-size:100% 1.5px}
  nav.top a:not(.cta):hover{background-size:calc(100% - 28px) 1.5px}
}
@media screen and (prefers-reduced-motion:no-preference){
  nav.top a,.footnav a,footer.bottom nav a{transition:background-size 260ms var(--ease-io),background-color var(--dur-fast) var(--ease-io)}
  .cta,nav.top a.cta{transition:translate var(--dur-fast) var(--ease-out),scale 90ms var(--ease-spring),background-color var(--dur-fast) var(--ease-out)}
  .cta:focus-visible{translate:0 -2px}
  .cta:active{scale:.97}
  @media (hover:hover){
    .cta:hover{translate:0 -2px}
    .cta:hover:not(:focus-visible){box-shadow:0 12px 24px -12px rgba(200,67,20,.65);transition:translate var(--dur-fast) var(--ease-out),scale 90ms var(--ease-spring),background-color var(--dur-fast) var(--ease-out),box-shadow var(--dur-fast) var(--ease-out)}
  }
  .menu-btn,.menu-panel a.menu-row{-webkit-tap-highlight-color:transparent;transition:scale 90ms var(--ease-spring),background-color var(--dur-fast) var(--ease-io)}
  .menu-btn:active{scale:.93}
  .menu-panel a.menu-row:active{scale:.985}
  details.menu[open]:not(.menu-closing):has(>summary[aria-expanded]) .menu-panel{animation:menu-in 220ms var(--ease-out)}
}
/* The menu opens like a blind (a clip: its links never move), with menu-v3.js only. */
@keyframes menu-in{from{clip-path:inset(0 -60px 100% -60px)}to{clip-path:inset(0 -60px -60px -60px)}}
/* Page transitions (decision 0114, 2026-12-29): opacity is allowed only inside View
   Transition snapshot pseudo-elements during navigation; a page type only. */
@media screen and (prefers-reduced-motion:no-preference){
  @view-transition{navigation:auto;types:page}
  html:active-view-transition-type(page) header.top{view-transition-name:site-header}
  html:active-view-transition-type(page) main{view-transition-name:site-main}
  ::view-transition-group(site-header),::view-transition-old(site-header),::view-transition-new(site-header){animation:none}
  ::view-transition-old(site-main){animation:vt-out 220ms var(--ease-io) both}
  ::view-transition-new(site-main){animation:vt-in 260ms var(--ease-out) both}
  html:is(.vt-back,:active-view-transition-type(back))::view-transition-old(site-main){animation-name:vt-out-back}
  html:is(.vt-back,:active-view-transition-type(back))::view-transition-new(site-main){animation-name:vt-in-back}
  ::view-transition-group(site-main){animation-duration:260ms}
}
@keyframes vt-out{to{opacity:0;translate:-10px 0}}
@keyframes vt-in{from{opacity:0;translate:10px 0}}
@keyframes vt-out-back{to{opacity:0;translate:10px 0}}
@keyframes vt-in-back{from{opacity:0;translate:-10px 0}}
@media print{header.top{position:static}header.top nav,details.menu,footer.bottom nav,.footnav,.foot-qr,.foot-try-m,.foot-art{display:none}.foot{background:none}footer.bottom{color:inherit}.footlogo img{display:none}.footlogo .foot-logo-print{display:block}}
`;

/** The header's demo rules (decision 0049), sent only while the demo is on, so
 * with it off every page is exactly as before. */
const DEMO_HEADER_STYLE = `
/* The demo's way in (decision 0049), only while the demo is on: "Try the demo"
   in the wide header, "Demo" in the phone menu (decision 0117). */
header.top .demo-short{display:none}
`;

/** One public page: the shared head, header and footer around a body. The
 * front page passes its own extra rules as `style`. */
export function layout(
  title: string,
  description: string,
  appUrl: string,
  body: string,
  style = '',
  /** The phone menu's closing script (decision 0030). Off for a page that must
   * run nothing at all when opened, such as the unsubscribe page. */
  {
    menuScript = true,
    scripts = [],
    headScripts = [],
    path,
    jsonLd = [],
    demo = false,
    signupFrom,
    lang = 'en',
    alternates,
    noindex = false,
    about = false,
    scheduling = false,
  }: {
    menuScript?: boolean;
    /** Delivery scheduling is on (SCHEDULING_ENABLED, decision 0047): the
     * footer lists the dock page under Solutions. Off, the footer is as before. */
    scheduling?: boolean;
    /** Kept out of search results: <meta name="robots" content="noindex">. */
    noindex?: boolean;
    /** The page's slug, so the header's Start free trial says where it came
     * from (signup?from=…). The sign-up page reads and keeps nothing from it. */
    signupFrom?: string;
    /** The live demo is on (DEMO_ENABLED): its links in the header and footer. */
    demo?: boolean;
    /** A page's own scripts, after the menu's: external and versioned (decision 0046). */
    scripts?: readonly string[];
    /** Scripts that must run before the first paint, in <head> after the styles,
     * without defer: external and versioned (the front page's motion, decision 0114). */
    headScripts?: readonly string[];
  } & PageMeta = {},
): string {
  const app = escapeHtml(appUrl);
  const signup = `${app}/signup${signupFrom ? `?from=${encodeURIComponent(signupFrom)}` : ''}`;
  const canonical = path === undefined ? null : escapeHtml(`${WEBSITE}${path}`);
  // Share previews: title, description, address and card image (decision 0043).
  const share = [
    ['og:type', 'website'],
    ['og:site_name', COMPANY.product],
    ['og:title', title],
    ['og:description', description],
    ...(canonical ? [['og:url', `${WEBSITE}${path ?? ''}`]] : []),
    ['og:image', SHARE_IMAGE],
    ['og:image:width', '1200'],
    ['og:image:height', '630'],
    ['og:image:alt', `${COMPANY.product}: visitor sign-in for plants and warehouses`],
    ['og:locale', lang === 'es' ? 'es_US' : 'en_US'],
    ...(alternates ? [['og:locale:alternate', lang === 'es' ? 'en_US' : 'es_US']] : []),
  ]
    .map(
      ([property, content]) =>
        `<meta property="${property ?? ''}" content="${escapeHtml(content ?? '')}">`,
    )
    .join('\n');
  const hreflang = alternates
    ? `${(
        [
          ['en', alternates.en],
          ['es', alternates.es],
          ['x-default', alternates.en],
        ] as const
      )
        .map(
          ([code, href]) =>
            `<link rel="alternate" hreflang="${code}" href="${escapeHtml(`${WEBSITE}${href}`)}">`,
        )
        .join('\n')}\n`
    : '';
  const w = (key: 'pricing' | 'signIn' | 'startTrial' | 'main' | 'menu' | 'howItWorks') =>
    SITE_TEXT[key][lang];
  // The footer is English (its links name English pages): on a Spanish page it
  // says so, for screen readers (WCAG 3.1.2).
  const footLang = lang === 'en' ? '' : ' lang="en"';
  return `<!doctype html>
<html lang="${lang}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="format-detection" content="telephone=no">
<title>${escapeHtml(title)}</title>
<link rel="icon" href="/favicon-v2.ico" sizes="16x16 32x32 48x48">
<link rel="icon" href="/favicon-32x32-v2.png" type="image/png" sizes="32x32">
<link rel="apple-touch-icon" href="/apple-touch-icon-v2.png">
<link rel="manifest" href="/site.webmanifest">
<meta name="theme-color" content="#0B3B3C">
<meta name="description" content="${escapeHtml(description)}">
${noindex ? '<meta name="robots" content="noindex">\n' : ''}${canonical ? `<link rel="canonical" href="${canonical}">\n` : ''}${hreflang}${share}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:image" content="${escapeHtml(SHARE_IMAGE)}">
${path === undefined ? '' : jsonLdBlock(structuredData(path, title, jsonLd, lang, about))}
<link rel="preload" href="/brand/fonts/bricolage-grotesque-display-v1.woff2" as="font" type="font/woff2" crossorigin>
<style>${BASE_STYLE}${demo ? DEMO_HEADER_STYLE : ''}${style}</style>
${headScripts
  .map(
    (src) => `<script src="${escapeHtml(src)}"></script>
`,
  )
  .join('')}</head>
<body>
<header class="top${demo ? ' has-demo' : ''}">
  <div class="wrap">
    <a class="brand" href="/"><img src="${SITE_LOGO}" alt="${COMPANY.product}" width="145" height="34"></a>
    <nav class="top" aria-label="${w('main')}">
      <a class="how" href="/#how-it-works">${w('howItWorks')}</a>
      <a class="pricing" href="/#pricing">${w('pricing')}</a>
      ${
        demo
          ? `<a class="demo" href="/try"><span class="demo-long">${tryEn('headerLink')}</span><span class="demo-short">${tryEn('headerLinkShort')}</span></a>
      `
          : ''
      }<a href="${app}/login">${w('signIn')}</a>
      <a class="cta cta-d" href="${signup}">${w('startTrial')}</a>
    </nav>
    <details class="menu">
      <summary class="menu-btn" aria-label="${w('menu')}"><svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path class="i-open" d="M4 7h16M4 12h16M4 17h16"/><path class="i-close" d="M6 6l12 12M18 6L6 18"/></svg></summary>
      <div class="menu-panel">
        <nav aria-label="${w('menu')}">
          <a class="cta menu-cta" href="${signup}">${w('startTrial')}</a>
          ${
            demo
              ? `<a class="menu-row" href="/try">${tryEn('headerLinkShort')}</a>
          `
              : ''
          }<a class="menu-row" href="/#how-it-works">${w('howItWorks')}</a>
          <a class="menu-row" href="/#pricing">${w('pricing')}</a>
          <a class="menu-row" href="${app}/login">${w('signIn')}</a>
        </nav>
      </div>
    </details>
  </div>
</header>
${body}
<div class="foot"${footLang}><div class="footlogo"><img src="${FOOTER_LOGO}" alt="" width="144" height="30"><img class="foot-logo-print" src="${FOOTER_LOGO_PRINT}" alt="" width="144" height="30">${demo ? FOOTER_DEMO : ''}</div>
${footerNav(demo, publicPagesFor({ scheduling }))}
<footer class="bottom">
  <p>${COMPANY.product} is a product of ${COMPANY.legalName}, ${COMPANY.mailingAddress}.
  Support: <a href="mailto:${COMPANY.email}">${COMPANY.email}</a></p>
  <nav aria-label="Legal">
    <a href="/terms">Terms of Service</a>
    <a href="/privacy">Privacy Policy</a>
    <a href="/#refunds">Refund &amp; Cancellation</a>
    <a href="/dpa">Data Processing Addendum</a>
  </nav>
</footer>
<div class="foot-art" aria-hidden="true"><img src="${FOOTER_ART}" alt="" width="1280" height="696" loading="lazy" decoding="async"></div></div>
${menuScript ? '<script src="/site/menu-v3.js" defer></script>\n' : ''}${scripts.map((src) => `<script src="${escapeHtml(src)}" defer></script>\n`).join('')}</body>
</html>`;
}

export function legalPage(
  doc: LegalDocument,
  appUrl: string,
  demo = false,
  scheduling = false,
): string {
  lastHeadingId = '';
  const html = markdown.parse(legalSource(doc), { async: false });
  const body = `<main class="doc">${html}</main>`;
  return layout(`${LEGAL_TITLES[doc]} | ${COMPANY.product}`, DESCRIPTIONS[doc], appUrl, body, '', {
    path: `/${doc}`,
    demo,
    scheduling,
  });
}

/** An address the public site does not have: a real 404, in the site's own
 * layout, with the way home. English first, then Spanish. */
export function notFoundPage(appUrl: string, demo = false, scheduling = false): string {
  return layout(
    `Page not found | ${COMPANY.product}`,
    'There is no page at this address.',
    appUrl,
    `<main class="doc">
<h1>Page not found</h1>
<p>There is no page at this address. It may have moved, or the link may be mistyped.</p>
<p><a href="/">Go to the ${COMPANY.product} home page</a></p>
<p lang="es">No hay ninguna página en esta dirección. <a href="/">Ir a la página principal de ${COMPANY.product}</a></p>
</main>`,
    '',
    { demo, scheduling },
  );
}
