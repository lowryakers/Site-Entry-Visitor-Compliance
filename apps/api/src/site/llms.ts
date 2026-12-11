// /llms.txt (llmstxt.org): a short Markdown summary of the public site for
// language-model tools. Facts only, from the same constants as the pages: no
// claims of compliance or certification (decision 0043).
import { COMPANY } from '@app/shared/legal';
import { PRICES, TRIAL_DAYS } from '@app/shared/plans';

export function llmsTxt(): string {
  const site = COMPANY.website.replace(/\/+$/, '');
  return `# ${COMPANY.product}

> Visitor, contractor and driver sign-in for small plants, warehouses and job sites. Visitors scan a QR code at the entrance and sign in on their own phone, in English or Spanish: screening questions, signed site rules and certificates of insurance, with a visit log and evacuation roll call for the site.

- Who it is for: owners and managers of small plants, warehouses, 3PLs and job sites.
- Price: $${String(PRICES.monthly)} per location per month, or $${String(PRICES.yearly)} per location per year. ${String(TRIAL_DAYS)}-day free trial; a card is required to start it.
- Languages: English and Spanish, for visitors and staff.
- Made by ${COMPANY.legalName}. Contact: ${COMPANY.email}.

## Pages

- [Home](${site}/): what it does, pricing and questions
- [Quickstart](${site}/quickstart): from sign-up to the first visitor
- [Security & privacy](${site}/security): what is kept, who can see it, how it is protected
- [Support](${site}/support): how to get help, in English and Spanish
- [Terms of Service](${site}/terms)
- [Privacy Policy](${site}/privacy)
- [Data Processing Addendum](${site}/dpa)
`;
}
