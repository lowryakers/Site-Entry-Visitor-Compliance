// Entrisa's own logo, from the brand files in public/brand/ (the single source:
// never an inline copy of the paths). For Entrisa's own screens; a customer's
// screens lead with the customer's logo.

// Logo v2 (docs/brand/BRAND-GUIDE.md): the teal tile on light backgrounds,
// the no-tile mark in its light- or dark-background colours.
const FILES = {
  'horizontal-teal': { file: 'entrisa-logo-horizontal-teal-v2.svg', ratio: 450.5 / 106 },
  'horizontal-none': { file: 'entrisa-logo-horizontal-none-v2.svg', ratio: 444.352 / 92.58 },
  'horizontal-none-dark': {
    file: 'entrisa-logo-horizontal-none-dark-v2.svg',
    ratio: 444.352 / 92.58,
  },
  'horizontal-one-color': {
    file: 'entrisa-logo-horizontal-one-color-v2.svg',
    ratio: 444.352 / 92.58,
  },
  'mark-teal': { file: 'entrisa-mark-teal-v2.svg', ratio: 1 },
  'mark-none': { file: 'entrisa-mark-none-v2.svg', ratio: 1 },
  'mark-none-dark': { file: 'entrisa-mark-none-dark-v2.svg', ratio: 1 },
} as const;

export type EntrisaLogoVariant = keyof typeof FILES;

export function EntrisaLogo({
  variant = 'horizontal-teal',
  height,
  decorative = false,
  className,
}: {
  variant?: EntrisaLogoVariant;
  /** Height in CSS pixels; the width follows the artwork. */
  height: number;
  /** Next to the word "Entrisa" already: hidden from screen readers. */
  decorative?: boolean;
  className?: string;
}) {
  const { file, ratio } = FILES[variant];
  return (
    <img
      src={`/brand/${file}`}
      alt={decorative ? '' : 'Entrisa'}
      height={height}
      width={Math.round(height * ratio)}
      className={className}
    />
  );
}
