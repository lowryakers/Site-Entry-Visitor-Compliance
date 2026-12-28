// Entrisa's own logo, from the brand files in public/brand/ (the single source:
// never an inline copy of the paths). For Entrisa's own screens; a customer's
// screens lead with the customer's logo.

const FILES = {
  'horizontal-light': { file: 'entrisa-logo-horizontal-light.svg', ratio: 772.47 / 179.84 },
  'horizontal-dark': { file: 'entrisa-logo-horizontal-dark.svg', ratio: 772.47 / 179.84 },
  // The public site's header logo, in the palette's Deep Teal (decision 0129):
  // the staff app's header and the account screens.
  'horizontal-deep-teal': { file: 'entrisa-logo-horizontal-deep-teal.svg', ratio: 772.47 / 179.84 },
  'mark-light': { file: 'entrisa-mark-light.svg', ratio: 1 },
  'mark-dark': { file: 'entrisa-mark-dark.svg', ratio: 1 },
  'wordmark-light': { file: 'entrisa-wordmark-light.svg', ratio: 509.97 / 129.18 },
} as const;

export type EntrisaLogoVariant = keyof typeof FILES;

export function EntrisaLogo({
  variant = 'horizontal-light',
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
