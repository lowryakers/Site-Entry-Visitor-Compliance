// How the public pages write money and dates. Shared by the comparison pages
// (decision 0052), the cost guide (0063) and the feature comparison (0066).

/** Dollars as the pages show them: "$4,344". */
export const dollars = (n: number) => `$${n.toLocaleString('en-US')}`;

/** Euros as a vendor publishes them, with cents: "€1,199.40". Never converted. */
export const euros = (n: number) =>
  `€${n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** "2026-12-12" as "December 12, 2026" (or in Spanish, "12 de diciembre de 2026"). */
export const publishedOn = (iso: string, lang: 'en' | 'es' = 'en') =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString(lang === 'en' ? 'en-US' : 'es-US', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
    timeZone: 'UTC',
  });
