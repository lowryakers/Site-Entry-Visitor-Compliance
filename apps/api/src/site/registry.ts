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
  /** YYYY-MM-DD, when the page last changed, for the sitemap. Without one the
   * sitemap says the deploy's date. */
  lastmod?: string;
  /** One line for /llms.txt: what the page covers. */
  summary?: string;
}

/** The legal documents' names, as links and in their pages' titles. */
export const LEGAL_TITLES: Record<LegalDocument, string> = {
  terms: 'Terms of Service',
  privacy: 'Privacy Policy',
  dpa: 'Data Processing Addendum',
};

export const PUBLIC_PAGES: readonly PublicPage[] = [
  {
    path: '/',
    title: 'Home',
    group: 'product',
    footer: false,
    summary: 'what it does, pricing and questions',
  },
  ...LEGAL_DOCUMENTS.map((doc): PublicPage => ({
    path: `/${doc}`,
    title: LEGAL_TITLES[doc],
    group: 'legal',
    // The legal links are the footer's reviewed part (stripe-reviewed.html),
    // written out there, not built from here.
    footer: false,
  })),
  {
    path: '/support',
    title: 'Support',
    group: 'help',
    footer: true,
    summary: 'how to get help, in English and Spanish',
  },
  {
    path: '/plain-terms',
    title: 'Plain terms',
    group: 'help',
    footer: true,
    summary: 'the Terms of Service in plain words, each line linked to its section',
  },
  {
    path: '/quickstart',
    title: 'Quickstart',
    group: 'product',
    footer: true,
    summary: 'from sign-up to the first visitor',
  },
  {
    path: '/security',
    title: 'Security & privacy',
    group: 'product',
    footer: true,
    summary: 'what is kept, who can see it, how it is protected',
  },
  // The setup guide for AI assistants: a plain page and its Markdown copy.
  // Not in the footer.
  {
    path: '/agents',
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
    title: 'Check-in record',
    group: 'help',
    footer: false,
    summary:
      'check-ins started, finished and ended on a server error, across all sites, last 30 days',
  },
  // The solution pages (decision 0051): one per problem a buyer searches for.
  {
    path: '/food-plant-visitor-sign-in',
    title: 'Food plant visitor sign-in',
    group: 'solutions',
    footer: true,
    summary: 'illness screening that stops entry, signed food safety rules, audit records',
  },
  {
    path: '/visitor-management-for-manufacturing',
    title: 'Visitor management for manufacturing',
    group: 'solutions',
    footer: true,
    summary: 'safety rules signed on the phone, who is on site, roll call',
  },
  {
    path: '/contractor-sign-in',
    title: 'Contractor sign-in',
    group: 'solutions',
    footer: true,
    // Its answer on reading the certificate's date (decision 0109).
    lastmod: '2026-12-19',
    summary: 'contractor rules and certificates of insurance before work starts',
  },
  {
    path: '/warehouse-driver-check-in',
    title: 'Warehouse driver check-in',
    group: 'solutions',
    footer: true,
    summary: 'truck drivers and visitors checked in at the dock on their own phone',
  },
  {
    path: '/digital-visitor-log',
    title: 'Digital visitor log',
    group: 'solutions',
    footer: true,
    summary: 'replacing the paper visitor book',
  },
  // The free tools (decision 0053): no account, nothing stored.
  {
    path: '/visitor-sign-in-sheet',
    title: 'Visitor sign-in sheets',
    group: 'tools',
    footer: true,
    summary: 'free printable visitor, food plant and contractor sign-in sheets (PDF)',
  },
  {
    path: '/visitor-policy-template',
    title: 'Entry procedure template',
    group: 'tools',
    footer: true,
    summary: 'a free visitor and contractor entry procedure template (Word and PDF)',
  },
  {
    path: '/visitor-health-questionnaire',
    title: 'Visitor health questionnaire',
    group: 'tools',
    footer: true,
    summary: 'a free printable health questionnaire for food plant visitors (PDF)',
  },
  {
    path: '/qr-sign-in-poster',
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
    summary: `Entrisa beside ${c.product}: dated, sourced prices for one site`,
  })),
  // The cost guide (decision 0063), in English and Spanish. The footer links
  // the English one; the two link each other.
  {
    path: COST_GUIDE_PATHS.en,
    title: 'Visitor management software cost',
    group: 'compare',
    footer: true,
    summary: 'what visitor sign-in software costs for one site for a year: dated, sourced prices',
  },
  {
    path: COST_GUIDE_PATHS.es,
    title: 'Costo del software de gestión de visitantes',
    group: 'compare',
    footer: false,
    summary: 'the cost guide in Spanish',
  },
  // The feature comparison (decision 0066), in English and Spanish. The footer
  // links the English one; the two link each other.
  {
    path: MATRIX_PATHS.en,
    title: 'Feature comparison',
    group: 'compare',
    footer: true,
    summary:
      'Entrisa beside five visitor sign-in vendors, what each plan costs for one site and what it includes, every cell dated and linked',
  },
  {
    path: MATRIX_PATHS.es,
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
    title: 'Dock appointment booking',
    group: 'solutions',
    footer: true,
    summary: 'one booking link for carriers, with a check-in code (decision 0047)',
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
