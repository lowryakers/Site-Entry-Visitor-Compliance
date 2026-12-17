// /llms.txt (llmstxt.org): a short Markdown summary of the public site for
// language-model tools. Facts only, from the same constants as the pages: no
// claims of compliance or certification (decision 0043).
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';
import { agentsLlmsSection } from './agents.ts';
import { deliveryLlmsLine } from './delivery.ts';
import { MATRIX_DOWNLOADS, MATRIX_PATHS, publicPagesFor } from './registry.ts';

// With scheduling on (SCHEDULING_ENABLED), one more line says what it does, and
// the page list is the registry with its switched pages, as the sitemap is.
// The "For AI agents" section links sign-up on the app's address, and the live
// demo while it is on.
export function llmsTxt(
  options: { scheduling?: boolean; appUrl?: string; demo?: boolean } = {},
): string {
  const scheduling = options.scheduling === true;
  const appUrl = (options.appUrl ?? COMPANY.website).replace(/\/+$/, '');
  const site = COMPANY.website.replace(/\/+$/, '');
  return `# ${COMPANY.product}

> Visitor, contractor and driver sign-in for small plants, warehouses and job sites. Visitors scan a QR code at the entrance and sign in on their own phone, in English or Spanish: screening questions, signed site rules and certificates of insurance, with a visit log and evacuation roll call for the site.

- Who it is for: owners and managers of small plants, warehouses, 3PLs and job sites.
- Price: $${String(PRICES.monthly)} per location per month, or $${String(PRICES.yearly)} per location per year. ${String(TRIAL_DAYS)}-day free trial; a payment method is required to start it.
- Languages: English and Spanish, for visitors and staff.
${scheduling ? `${deliveryLlmsLine()}\n` : ''}- Made by ${COMPANY.legalName}. Contact: ${COMPANY.email}.

## Pages

${publicPagesFor({ scheduling })
  .map((page) => `- [${page.title}](${site}${page.path})${page.summary ? `: ${page.summary}` : ''}`)
  .join('\n')}

${agentsLlmsSection(appUrl, options.demo === true)}
## Comparison data

- [Feature comparison](${site}${MATRIX_PATHS.en}): the page (HTML), ${COMPANY.product} beside five vendors, every cell dated and linked
- [Comparison data, Markdown](${site}${MATRIX_DOWNLOADS.md}): every cell's status, plan, source and the date it was checked, to read or paste into an AI tool
- [Comparison data, JSON](${site}${MATRIX_DOWNLOADS.json}): the same data as JSON
`;
}
