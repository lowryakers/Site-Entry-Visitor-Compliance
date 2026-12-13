// /llms.txt (llmstxt.org): a short Markdown summary of the public site for
// language-model tools. Facts only, from the same constants as the pages: no
// claims of compliance or certification (decision 0043).
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { PUBLIC_PAGES } from './registry.ts';

export function llmsTxt(): string {
  const site = COMPANY.website.replace(/\/+$/, '');
  return `# ${COMPANY.product}

> Visitor, contractor and driver sign-in for small plants, warehouses and job sites. Visitors scan a QR code at the entrance and sign in on their own phone, in English or Spanish: screening questions, signed site rules and certificates of insurance, with a visit log and evacuation roll call for the site.

- Who it is for: owners and managers of small plants, warehouses, 3PLs and job sites.
- Price: $${String(PRICES.monthly)} per location per month, or $${String(PRICES.yearly)} per location per year. ${String(TRIAL_DAYS)}-day free trial; a card is required to start it.
- Languages: English and Spanish, for visitors and staff.
- Made by ${COMPANY.legalName}. Contact: ${COMPANY.email}.

## Pages

${PUBLIC_PAGES.map((page) => `- [${page.title}](${site}${page.path})${page.summary ? `: ${page.summary}` : ''}`).join('\n')}
`;
}
