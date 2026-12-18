// The legal documents in force, by version. The words live in /legal/<doc>/<version>.md;
// an attorney's edits arrive as a new version file and a change here (decision 0020).
// No validation library, so the web app can show the versions it asks people to accept.
export const LEGAL_DOCUMENTS = ['terms', 'privacy', 'dpa'] as const;
export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];

export const LEGAL_VERSIONS: Record<LegalDocument, string> = {
  terms: '2026-12-8',
  privacy: '2026-12-13',
  dpa: '2026-12-5',
};

/** Accepted at sign-up. The DPA is offered to customers who ask for one, not clicked through. */
export const ACCEPTED_AT_SIGNUP: readonly LegalDocument[] = ['terms', 'privacy'];

/** The company behind the product, as it appears on every public page. */
export const COMPANY = {
  product: 'Entrisa',
  legalName: 'Clinker Software LLC',
  mailingAddress: '30 E Broadway, Suite 203, Salt Lake City, UT 84111',
  email: 'hello@entrisa.com',
  website: 'https://entrisa.com',
} as const;
