// A QR code drawn as SVG from the encoder's grid. Shared by the QR page and the poster.
import { encode } from 'uqr';

/** The QR code as SVG squares from the encoder's grid: no markup is injected. */
export function QrCode({
  text,
  label,
  className = 'w-full max-w-[22rem]',
}: {
  text: string;
  label: string;
  className?: string;
}) {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const cells: string[] = [];
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) cells.push(`M${x} ${y}h1v1h-1z`);
    });
  });
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${size} ${size}`}
      shapeRendering="crispEdges"
      className={`aspect-square bg-white ${className}`}
    >
      <path d={cells.join('')} fill="#000" />
    </svg>
  );
}
