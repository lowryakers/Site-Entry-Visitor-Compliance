// The poster's QR code is checked the strictest way there is: screenshot it,
// decode it, and require that it opens this site's sign-in link. The logo the
// owner uploads must appear on the poster and on the visitor's screens.
import { expect, test } from './test.ts';
import jsQR from 'jsqr';
import { PNG } from 'pngjs';
import { signUpSite } from './accounts.ts';
import { screenIsSound, useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;

/** A small solid-colour PNG, made here so the test needs no binary fixtures. */
function logoPng(): Buffer {
  const png = new PNG({ width: 120, height: 40 });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 15;
    png.data[i + 1] = 118;
    png.data[i + 2] = 110;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

test('the poster’s QR code scans to the site’s sign-in link, and the logo shows', async ({
  page,
  browserName,
}, info) => {
  await useLanguage(page, 'en');
  const site = await signUpSite(page, `poster-${info.project.name}`);
  const company = `Site poster-${info.project.name}`;

  // Upload a logo.
  await page.getByRole('link', { name: m['nav.setup'] }).click();
  await page
    .getByLabel(m['branding.choose'])
    .setInputFiles({ name: 'logo.png', mimeType: 'image/png', buffer: logoPng() });
  await expect(
    page.getByRole('img', { name: m['branding.alt'].replace('{name}', company) }),
  ).toBeVisible();
  await screenIsSound(page);

  // The poster.
  await page.getByRole('link', { name: m['nav.qr'] }).click();
  await page.getByRole('link', { name: m['poster.print'] }).click();
  const poster = page.getByRole('article', { name: m['poster.open'] });
  await expect(poster.getByText(m['poster.headline'])).toBeVisible();
  await expect(
    poster.getByRole('img', { name: m['branding.alt'].replace('{name}', company) }),
  ).toBeVisible();
  await screenIsSound(page);

  // Entrisa's small mark, last, loaded, and still on one printed Letter page.
  const mark = poster.getByRole('img', { name: 'Entrisa', exact: true });
  await expect(mark).toHaveAttribute('src', '/brand/entrisa-mark-light.svg');
  expect(await mark.evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)).toBe(
    true,
  );
  if (browserName === 'chromium') {
    await page.emulateMedia({ media: 'print' });
    await expect(mark).toBeVisible();
    const pdf = (await page.pdf({ format: 'Letter' })).toString('latin1');
    expect(pdf.match(/\/Type\s*\/Page[^s]/g)).toHaveLength(1);
    await page.emulateMedia({ media: 'screen' });
  }

  const code = poster.getByRole('img', { name: new RegExp(`^${m['poster.headline']}`) });
  const image = PNG.sync.read(await code.screenshot());
  const decoded = jsQR(new Uint8ClampedArray(image.data), image.width, image.height);
  expect(decoded?.data && new URL(decoded.data).pathname).toBe(site.qrPath);

  // A visitor sees the logo too.
  await page.goto(site.qrPath);
  await expect(page.getByRole('img', { name: company })).toBeVisible();
});
