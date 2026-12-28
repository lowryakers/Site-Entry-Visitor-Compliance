// Draws the 1200×630 share card (decision 0043) into
// apps/web/public/brand/og-entrisa-v<N>.png from the HTML template below.
//
//   node apps/web/scripts/make-share-image.ts
//
// Chromium (Playwright) renders it at 1200×630, deviceScaleFactor 1, so the PNG
// is exactly 1200×630. The look follows the front page: the palette in
// apps/api/src/site/pages.ts, Bricolage Grotesque from /brand/fonts/ for the
// headline, the logo from /brand/, and the hero's "On site now" card.
// The body text is set in Inter, which the cloud sessions have installed; on a
// machine without it the browser falls back and the bytes differ.
//
// Files under /brand/ with a version in their name are cached for a year and
// never changed in place: a changed picture gets the next version, a new
// SHARE_IMAGE in pages.ts and a line in decision 0043. Every name and company
// on the card is sample data.
import { readFileSync, statSync } from 'node:fs';
import { chromium } from '@playwright/test';

const VERSION = 3;
const brand = (name: string) => new URL(`../public/brand/${name}`, import.meta.url);
const out = brand(`og-entrisa-v${String(VERSION)}.png`);
const dataUri = (name: string, type: string) =>
  `data:${type};base64,${readFileSync(brand(name)).toString('base64')}`;

const font = dataUri('fonts/bricolage-grotesque-display-v1.woff2', 'font/woff2');
const logo = dataUri('entrisa-logo-horizontal-deep-teal.svg', 'image/svg+xml');
const tick =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';

const people = [
  ['SV', 'var(--teal)', 'Sample Visitor', 'Sample Packaging Co.', '8:42 AM'],
  ['SC', '#B7571F', 'Sample Contractor', 'Sample HVAC Services', '8:15 AM'],
  ['SA', '#5B4BB0', 'Sample Auditor', 'Sample Lab Testing', '9:05 AM'],
  ['SD', '#2F6B3F', 'Sample Driver', 'Sample Freight Co.', '9:20 AM'],
] as const;

const html = `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><style>
@font-face{font-family:'Bricolage Grotesque';src:url('${font}') format('woff2');font-weight:200 800}
:root{
  --teal:#0B3B3C;--teal-900:#062122;--stage-light:#135557;--paper:#F6F4EF;
  --muted:#3D5758;--accent:#C84314;--mint-100:#DDF5F0;
  --display:'Bricolage Grotesque',sans-serif;--sans:'Inter',system-ui,sans-serif;
  --shadow:0 1px 2px rgba(11,59,60,.06),0 12px 32px -8px rgba(11,59,60,.22);
}
*{box-sizing:border-box}
html,body{margin:0;width:1200px;height:630px;overflow:hidden}
body{background:var(--paper);color:var(--teal);font-family:var(--sans);-webkit-font-smoothing:antialiased;position:relative}
.copy{position:absolute;left:72px;top:100px;width:560px}
.logo{display:block;height:50px;width:auto}
h1{font:500 66px/1.02 var(--display);letter-spacing:-.02em;margin:62px 0 26px;text-wrap:balance}
h1 .nw{white-space:nowrap}
h1 em{font-style:normal;font-synthesis:none;color:var(--accent)}
.sub{font-size:24px;line-height:1.45;color:var(--muted);margin:0;max-width:520px}
.stage{position:absolute;left:676px;top:56px;width:468px;height:518px;border-radius:36px;overflow:hidden;
  background:radial-gradient(120% 80% at 80% 0%,rgba(255,107,53,.18),transparent 55%),
    linear-gradient(160deg,var(--stage-light) 0%,var(--teal) 48%,var(--teal-900) 120%)}
.stage::before{content:'';position:absolute;inset:0;background-image:radial-gradient(rgba(255,255,255,.18) 1.4px,transparent 1.6px);
  background-size:26px 26px;-webkit-mask-image:linear-gradient(180deg,#000,transparent 80%)}
.sample{position:absolute;left:30px;bottom:18px;font-size:14px;color:rgba(255,255,255,.85)}
.onsite{position:absolute;left:40px;top:112px;width:388px;background:#fff;border-radius:24px;padding:20px 22px 10px;box-shadow:var(--shadow)}
.head{display:flex;align-items:center;justify-content:space-between;margin-bottom:6px}
.title{display:flex;align-items:center;gap:10px;font-weight:700;font-size:20px}
.dot{width:10px;height:10px;border-radius:50%;background:#12805C;box-shadow:0 0 0 4px rgba(18,128,92,.2)}
.pill{font-weight:700;font-size:14px;padding:5px 12px;border-radius:99px;background:var(--mint-100);color:var(--teal-900)}
.person{display:grid;grid-template-columns:42px 1fr auto;gap:13px;align-items:center;padding:11px 0;border-top:1px solid #E8ECEE}
.person:first-of-type{border-top:0}
.av{width:42px;height:42px;border-radius:50%;display:grid;place-items:center;font-weight:700;font-size:14px;color:#fff}
.person strong{display:block;font-size:17px;line-height:1.25}
.person span{font-size:14.5px;color:#586a73}
.person time{font-weight:600;font-size:14.5px;color:#33464f}
.chip{position:absolute;display:inline-flex;align-items:center;gap:10px;background:#fff;border-radius:999px;padding:11px 20px 11px 12px;
  font-weight:700;font-size:17px;color:var(--teal);box-shadow:var(--shadow);white-space:nowrap}
.chip i{width:28px;height:28px;border-radius:50%;background:#12805C;display:grid;place-items:center;color:#fff}
.chip svg{width:15px;height:15px}
.c1{left:40px;top:40px}
</style></head><body>
<div class="copy">
  <img class="logo" src="${logo}" alt="Entrisa">
  <h1>Visitor <span class="nw">sign-in</span> for <em>plants and warehouses</em></h1>
  <p class="sub">QR sign-in, screening, and signed site rules, in English and Spanish.</p>
</div>
<div class="stage">
  <div class="chip c1"><i>${tick}</i>Rules signed in Spanish</div>
  <div class="onsite">
    <div class="head"><div class="title"><span class="dot"></span>On site now</div><span class="pill">4 people</span></div>
    ${people
      .map(
        ([initials, colour, name, company, time]) =>
          `<div class="person"><div class="av" style="background:${colour}">${initials}</div><div><strong>${name}</strong><span>${company}</span></div><time>${time}</time></div>`,
      )
      .join('\n    ')}
  </div>
  <span class="sample">Illustration with sample data</span>
</div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({
    viewport: { width: 1200, height: 630 },
    deviceScaleFactor: 1,
  });
  await page.setContent(html, { waitUntil: 'load' });
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  await page.screenshot({ path: out.pathname, type: 'png', omitBackground: false });
} finally {
  await browser.close();
}
console.log(`wrote ${out.pathname} (${String(Math.round(statSync(out).size / 1024))} KB)`);
