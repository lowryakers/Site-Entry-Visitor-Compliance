// Every indexable page of the public website, in one list (decision 0054).
// The sitemap, /llms.txt's page list, the footer's links and the front page's
// "Guides and free tools" row are all built from it, and the site tests check
// every row against the server: a page added here is crawled, linted and
// listed everywhere without anyone remembering to.
//
// Adding a public page: register its route, then add one row here. That is all
// the wiring there is (vite.config.ts reads this list too).
import { LEGAL_DOCUMENTS, type LegalDocument } from '@app/shared/legal';
import { COMPETITORS } from './competitors.ts';

/** The cost guide's address in each language (decision 0063). */
export const COST_GUIDE_PATHS = {
  en: '/visitor-management-software-cost',
  es: '/es/visitor-management-software-cost',
} as const satisfies Record<'en' | 'es', string>;

/** The feature comparison's address in each language (decision 0066). */
export const MATRIX_PATHS = {
  en: '/compare',
  es: '/es/compare',
} as const satisfies Record<'en' | 'es', string>;

/** The feature comparison's data, to download (decision 0066). Not HTML, so
 * not registry rows: /llms.txt lists them in its own section. */
export const MATRIX_DOWNLOADS = {
  json: '/compare.json',
  md: '/compare.md',
} as const;

/** The sample audit packet's address in each language (decision 0070). A PDF,
 * not a registry row: linked from pricing, noindex. */
export const SAMPLE_PACKET_PATHS = {
  en: '/sample-audit-packet.pdf',
  es: '/es/sample-audit-packet.pdf',
} as const satisfies Record<'en' | 'es', string>;

/** Where a page sits on the site: the footer groups it under these. */
export type PageGroup = 'product' | 'solutions' | 'compare' | 'tools' | 'legal' | 'help';

export interface PublicPage {
  /** The page's path on the website: "/", "/quickstart". Its canonical address
   * is https://entrisa.com{path}. */
  path: string;
  /** Its short name, as a link: the footer, the breadcrumb, /llms.txt. Not the
   * <title> (each page sets that), and plain text, not HTML. */
  title: string;
  group: PageGroup;
  /** Linked from the footer of every page (under its group's heading). */
  footer: boolean;
  /** YYYY-MM-DD: the day what the page says last changed, for the sitemap
   * (decision 0107). Required, so the sitemap never falls back to the deploy's
   * date. Change it with the page's words, never on a deploy alone; the shared
   * header and footer do not count. Never later than today. */
  lastmod: string;
  /** One line for /llms.txt: what the page covers. */
  summary?: string;
}

/** When each legal document's words last changed (decision 0107): the date
 * its version file in legal/ was last edited. A new version changes it. */
const LEGAL_LASTMOD: Record<LegalDocument, string> = {
  terms: '2026-12-18',
  privacy: '2026-12-20',
  dpa: '2026-12-18',
};

/** When each comparison page's words last changed (decision 0107). */
const COMPETITOR_LASTMOD: Record<(typeof COMPETITORS)[number]['slug'], string> = {
  'envoy-alternative': '2026-12-24',
  'swipedon-alternative': '2026-12-24',
  'greetly-alternative': '2026-12-24',
  'ilobby-alternative': '2026-12-24',
};

/** The legal documents' names, as links and in their pages' titles. */
export const LEGAL_TITLES: Record<LegalDocument, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  dpa: 'Data Processing Addendum',
};

export const PUBLIC_PAGES: readonly PublicPage[] = [
  {
    path: '/',
    lastmod: '2026-12-24',
    title: 'Home',
    group: 'product',
    footer: false,
    summary: 'what it does, pricing and questions',
  },
  ...LEGAL_DOCUMENTS.map((doc): PublicPage => ({
    path: `/${doc}`,
    title: LEGAL_TITLES[doc],
    group: 'legal',
    lastmod: LEGAL_LASTMOD[doc],
    // The legal links are the footer's reviewed part (stripe-reviewed.html),
    // written out there, not built from here.
    footer: false,
  })),
  {
    path: '/support',
    lastmod: '2026-12-23',
    title: 'Support',
    group: 'help',
    footer: true,
    summary: 'how to get help, in English and Spanish',
  },
  {
    path: '/plain-terms',
    lastmod: '2026-12-24',
    title: 'Plain terms',
    group: 'help',
    footer: true,
    summary: 'the Terms of Service in plain words, each line linked to its section',
  },
  {
    path: '/quickstart',
    lastmod: '2026-12-23',
    title: 'Quickstart',
    group: 'product',
    footer: true,
    summary: 'from sign-up to the first visitor',
  },
  {
    path: '/security',
    lastmod: '2026-12-19',
    title: 'Security & privacy',
    group: 'product',
    footer: true,
    summary: 'what is kept, who can see it, how it is protected',
  },
  // The setup guide for AI assistants: a plain page and its Markdown copy.
  // Not in the footer.
  {
    path: '/agents',
    lastmod: '2026-12-17',
    title: 'Setup guide for AI assistants',
    group: 'help',
    footer: false,
    summary:
      'how an AI assistant can help an owner set up, step by step, and what it must never do',
  },
  // Our own check-in record (decision 0075): totals across every site, daily.
  // Not in the footer until it publishes numbers.
  {
    path: '/record',
    lastmod: '2026-12-23',
    title: 'Check-in record',
    group: 'help',
    footer: false,
    summary:
      'check-ins started, finished and ended on a server error, across all sites, last 30 days',
  },
  // Company facts in one place (decision 0107): what Entrisa is, what it
  // costs, who makes it.
  {
    path: '/about',
    lastmod: '2026-12-24',
    title: 'About Entrisa',
    group: 'product',
    footer: true,
    summary:
      'what Entrisa is, what it includes, its price, and the company that makes it (Clinker Software LLC)',
  },
  // The solution pages (decision 0051): one per problem a buyer searches for.
  {
    path: '/food-plant-visitor-sign-in',
    lastmod: '2026-12-24',
    title: 'Food plant visitor sign-in',
    group: 'solutions',
    footer: true,
    summary: 'illness screening that stops entry, signed food safety rules, audit records',
  },
  {
    path: '/visitor-management-for-manufacturing',
    lastmod: '2026-12-24',
    title: 'Manufacturing visitor sign-in',
    group: 'solutions',
    footer: true,
    summary: 'safety rules signed on the phone, who is on site, roll call',
  },
  {
    path: '/contractor-sign-in',
    // Its answer on reading the certificate's date (decision 0109).
    lastmod: '2026-12-24',
    title: 'Contractor sign-in',
    group: 'solutions',
    footer: true,
    summary: 'contractor rules and certificates of insurance before work starts',
  },
  {
    path: '/warehouse-driver-check-in',
    lastmod: '2026-12-24',
    title: 'Warehouse driver check-in',
    group: 'solutions',
    footer: true,
    summary: 'truck drivers and visitors checked in at the dock on their own phone',
  },
  {
    path: '/digital-visitor-log',
    lastmod: '2026-12-24',
    title: 'Digital visitor log',
    group: 'solutions',
    footer: true,
    summary: 'replacing the paper visitor book',
  },
  // Buyer questions in the buyer's words (decision 0107), on the same template.
  {
    path: '/contractor-coi-tracking',
    lastmod: '2026-12-24',
    title: 'Contractor COI tracking',
    group: 'solutions',
    footer: true,
    summary:
      'how a small plant keeps track of contractor certificates of insurance: uploaded on the phone, flagged when expired, emailed before they expire',
  },
  {
    path: '/emergency-roll-call',
    lastmod: '2026-12-24',
    title: 'Emergency roll call',
    group: 'solutions',
    footer: true,
    summary:
      'who is on site during an evacuation: the live On site now list and a roll call from any staff phone, online or offline',
  },
  // The free tools (decision 0053): no account, nothing stored.
  {
    path: '/visitor-sign-in-sheet',
    lastmod: '2026-12-24',
    title: 'Visitor sign-in sheets',
    group: 'tools',
    footer: true,
    summary: 'free printable visitor, food plant and contractor sign-in sheets (PDF)',
  },
  {
    path: '/visitor-policy-template',
    lastmod: '2026-12-13',
    title: 'Entry procedure template',
    group: 'tools',
    footer: true,
    summary: 'a free visitor and contractor entry procedure template (Word and PDF)',
  },
  {
    path: '/visitor-health-questionnaire',
    lastmod: '2026-12-15',
    title: 'Visitor health questionnaire',
    group: 'tools',
    footer: true,
    summary: 'a free printable health questionnaire for food plant visitors (PDF)',
  },
  {
    path: '/qr-sign-in-poster',
    lastmod: '2026-12-13',
    title: 'QR sign-in poster maker',
    group: 'tools',
    footer: true,
    summary: 'make a printable "Sign in here" QR poster for any https link',
  },
  // The comparison pages (decision 0052), one per competitor in competitors.ts.
  ...COMPETITORS.map((c): PublicPage => ({
    path: `/${c.slug}`,
    title: `${c.name} alternative`,
    group: 'compare',
    footer: true,
    // The day its words last changed (decision 0107): the "(2026)" titles.
    lastmod: COMPETITOR_LASTMOD[c.slug],
    summary: c.llmsSummary ?? `Entrisa beside ${c.product}: dated, sourced prices for one site`,
  })),
  // The cost guide (decision 0063), in English and Spanish. The footer links
  // the English one; the two link each other.
  {
    path: COST_GUIDE_PATHS.en,
    lastmod: '2026-12-24',
    title: 'Visitor management software cost',
    group: 'compare',
    footer: true,
    summary: 'what visitor sign-in software costs for one site for a year: dated, sourced prices',
  },
  {
    path: COST_GUIDE_PATHS.es,
    lastmod: '2026-12-24',
    title: 'Costo del software de gestión de visitantes',
    group: 'compare',
    footer: false,
    summary: 'the cost guide in Spanish',
  },
  // The feature comparison (decision 0066), in English and Spanish. The footer
  // links the English one; the two link each other.
  {
    path: MATRIX_PATHS.en,
    lastmod: '2026-12-24',
    title: 'Feature comparison',
    group: 'compare',
    footer: true,
    summary:
      'Entrisa beside five visitor sign-in vendors, what each plan costs for one site and what it includes, every cell dated and linked',
  },
  {
    path: MATRIX_PATHS.es,
    lastmod: '2026-12-24',
    title: 'Comparación de funciones',
    group: 'compare',
    footer: false,
    summary: 'the feature comparison in Spanish',
  },
];

/** The page "Visitor sign-in by Entrisa" leads to, through the app's counting
 * redirect (decision 0097). */
export const FOR_YOUR_SITE_PATH = '/for-your-site';

/** Pages served like the others but kept out of search and every list: not in
 * the sitemap, /llms.txt, the footer or the guides row, and marked noindex.
 * Reached only from a link of our own. */
export const NOINDEX_PAGES: readonly PublicPage[] = [
  // Beside /agents in spirit: a page for one kind of reader, linked from one
  // place. Here, a visitor who followed "Visitor sign-in by Entrisa".
  {
    path: FOR_YOUR_SITE_PATH,
    lastmod: '2026-12-18',
    title: 'Visitor sign-in for your site',
    group: 'product',
    footer: false,
  },
];

/** Pages that exist only while a server switch is on: in the sitemap only
 * then, and the ordinary 404 otherwise. */
export const SCHEDULING_PAGES: readonly PublicPage[] = [
  {
    path: '/dock-scheduling',
    lastmod: '2026-12-24',
    title: 'Appointment & delivery scheduling',
    group: 'solutions',
    footer: true,
    summary:
      'one booking link for clients and carriers to book a delivery, pickup or visit, with a check-in code',
  },
];

/** The registry with the server's switches applied. */
export const publicPagesFor = (flags: { scheduling: boolean }): readonly PublicPage[] =>
  flags.scheduling ? [...PUBLIC_PAGES, ...SCHEDULING_PAGES] : PUBLIC_PAGES;

/** Every page a search engine should know, in the registry's order. */
export const SITEMAP_PATHS: readonly string[] = PUBLIC_PAGES.map((page) => page.path);

/** The registry's row for a path, if it has one. */
export const publicPage = (path: string): PublicPage | undefined =>
  [...PUBLIC_PAGES, ...SCHEDULING_PAGES, ...NOINDEX_PAGES].find((page) => page.path === path);
