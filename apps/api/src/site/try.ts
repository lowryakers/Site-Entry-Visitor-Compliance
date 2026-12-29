// "Try a check-in yourself" (decision 0049): a band under the hero, shown only
// while the demo is on. One link, no script: phones get a full-width button;
// a desktop with a mouse also gets a QR code to scan, and the same link reads
// "or try it right here". The line above it has two versions by the same rule:
// the desktop one says to use your phone (for the QR code), the phone one does
// not, since the reader is already on it. The front page is English (decision 0046); the
// Spanish of each line is kept here, guarded by the site tests.
import { COMPANY } from '@app/shared/legal';
import { encode } from 'uqr';

export const TRY_TEXT = {
  heading: { en: 'Try a check-in yourself', es: 'Pruebe un registro usted mismo' },
  lineDesk: {
    en: 'Try the visitor side on your phone at a sample plant. No account needed — takes about 30 seconds.',
    es: 'Pruebe el lado del visitante en su teléfono, en una planta de ejemplo. No necesita una cuenta: toma unos 30 segundos.',
  },
  linePhone: {
    en: 'Try the visitor side at a sample plant. No account needed — takes about 30 seconds.',
    es: 'Pruebe el lado del visitante en una planta de ejemplo. No necesita una cuenta: toma unos 30 segundos.',
  },
  button: { en: 'Try a check-in now', es: 'Probar un registro ahora' },
  onThisScreen: { en: 'or try it right here', es: 'o pruébelo aquí mismo' },
  caption: { en: 'Scan with your phone’s camera', es: 'Escanee con la cámara de su teléfono' },
  qrLabel: {
    en: 'QR code that opens the sample check-in',
    es: 'Código QR que abre el registro de ejemplo',
  },
  // The other ways in (decision 0049): the header, the hero and "how it works"
  // buttons, and the footer, all to /try, all only while the demo is on.
  headerLink: { en: 'Try the demo', es: 'Pruebe la demostración' },
  // The same link where the header is tight (600px and under).
  headerLinkShort: { en: 'Demo', es: 'Demostración' },
  button2: { en: 'Try a check-in', es: 'Probar un registro' },
  footerLink: { en: 'Live demo', es: 'Demostración en vivo' },
  // The footer's QR badge (desktop): "Live demo", then button2 and this line.
  footerQrLine2: { en: 'on your phone', es: 'en su teléfono' },
} as const;

export const tryEn = (key: keyof typeof TRY_TEXT) => TRY_TEXT[key].en;
const en = tryEn;

/** Where the QR points: the website's own /try, so the code never has to change. */
export const TRY_URL = `${COMPANY.website}/try`;

/** The QR as one SVG path from the encoder's grid (as apps/web/src/ui/QrCode.tsx). */
export function qrSvg(text: string, label: string): string {
  const { data, size } = encode(text, { ecc: 'M', border: 2 });
  const cells: string[] = [];
  data.forEach((row, y) => {
    row.forEach((dark, x) => {
      if (dark) cells.push(`M${String(x)} ${String(y)}h1v1h-1z`);
    });
  });
  return `<svg role="img" aria-label="${label}" viewBox="0 0 ${String(size)} ${String(size)}" shape-rendering="crispEdges" width="168" height="168"><path d="${cells.join('')}" fill="#000"/></svg>`;
}

export const tryBand = () => `<section class="try" aria-labelledby="try-h">
  <div class="wrap try-in">
    <div class="try-copy">
      <h2 id="try-h">${en('heading')}</h2>
      <p><span class="try-line-phone">${en('linePhone')}</span><span class="try-line-desk">${en('lineDesk')}</span></p>
      <a class="btn primary try-now" href="/try"><span class="try-btn">${en('button')}</span><span class="try-alt">${en('onThisScreen')}</span></a>
    </div>
    <figure class="try-qr">
      ${qrSvg(TRY_URL, en('qrLabel'))}
      <figcaption>${en('caption')}</figcaption>
    </figure>
  </div>
</section>`;

export const CSS_TRY = `
.try{padding:28px 0;background:var(--mint-100);border-block:1px solid rgba(11,31,42,.08)}
.try-in{display:flex;align-items:center;justify-content:space-between;gap:32px}
.try-copy{flex:1;min-width:0}
.try h2{margin:0 0 6px;font:600 24px/1.2 var(--sans);color:var(--ink)}
.try p{margin:0 0 16px;color:var(--ink)}
.try-now{width:100%}
.try-alt,.try-line-desk{display:none}
.try-qr{display:none;margin:0;text-align:center}
.try-qr svg{display:block;background:#fff;padding:8px;border-radius:12px}
.try-qr figcaption{margin-top:8px;font-size:14px;color:var(--ink)}
@media (hover:hover) and (pointer:fine) and (min-width:900px){
  .try-qr{display:block}
  .try .btn.try-now{width:auto;min-height:auto;padding:0;background:none;box-shadow:none;color:var(--teal-900);text-decoration:underline;text-underline-offset:4px;font-weight:600}
  .try .btn.try-now:hover{transform:none;translate:none;background:none;box-shadow:none}
  .try .btn.try-now:active{background:none}
  .try-btn,.try-line-phone{display:none}
  .try-alt,.try-line-desk{display:inline}
}
`;
