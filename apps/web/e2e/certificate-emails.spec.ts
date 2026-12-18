// Contractor certificate emails (decision 0097), in English and Spanish. The
// e2e seed gives a site ("North Yard") contractors whose certificates expire
// in a week, one per browser project and language; the API's job emails them
// when it starts. Here the contractor reads that email, opens the upload link
// on their phone, uploads the new certificate, and opens the opt-out; the
// owner finds the setting on Setup. Each screen is checked for WCAG 2.2 AA,
// sideways scrolling and tap targets, and saved at 390 px for review
// (apps/web/.e2e/screenshots/certificate-*.png). The email text is saved next
// to them (apps/web/.e2e/emails/certificate-*.txt).
import { mkdirSync, writeFileSync } from 'node:fs';
import type { Locator, Page } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSiteByRequest } from './accounts.ts';
import {
  buttonsAreBigEnough,
  certificatePhoto,
  dayFromToday,
  screenIsSound,
  targetsFitTheDevice,
  useLanguage,
} from './flows.ts';
import { textsTo } from './mailbox.ts';
import { CATALOG } from './packs.ts';
import { certificateEn } from '../src/i18n/certificate-en.ts';
import { certificateEs } from '../src/i18n/certificate-es.ts';

const CERT = { en: certificateEn, es: certificateEs } as const;
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);
const EMAILS = new URL('../.e2e/emails/', import.meta.url);
const fill = (text: string, values: Record<string, string>) =>
  Object.entries(values).reduce((s, [k, v]) => s.replaceAll(`{${k}}`, v), text);

/** At 390 px wide, the size the review asks for; on every phone the checks run as is. */
async function shot(page: Page, name: string, part?: Locator) {
  mkdirSync(SHOTS, { recursive: true });
  const path = new URL(`certificate-${name}.png`, SHOTS).pathname;
  const size = page.viewportSize();
  await page.setViewportSize({ width: 390, height: size?.height ?? 844 });
  await page.evaluate(() => {
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  });
  if (part) {
    await part.scrollIntoViewIfNeeded();
    await part.screenshot({ path });
  } else await page.screenshot({ path, fullPage: true });
  if (size) await page.setViewportSize(size);
}

/** The newest certificate email to this address, waiting for the job to send it. */
async function certificateEmail(address: string): Promise<string> {
  for (let waited = 0; waited < 20_000; waited += 250) {
    const text = textsTo(address).at(-1);
    if (text) return text;
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`no certificate email to ${address}`);
}
const pathOf = (text: string, pattern: RegExp) => {
  const found = pattern.exec(text)?.[0];
  if (!found) throw new Error(`no link matching ${String(pattern)}`);
  return new URL(found).pathname;
};

test.skip(({ isMobile }) => !isMobile, 'a contractor’s own phone');

for (const language of ['en', 'es'] as const) {
  test(`${language}: the contractor's email, the upload page and the opt-out`, async ({
    page,
  }, info) => {
    const c = CERT[language];
    const device = info.project.name;
    const address = `certificate-${language}-${device}@example.com`;
    const name = language === 'es' ? 'Lucía' : 'Rosa';

    // The email: the date, the link, the opt-out and the postal footer.
    const text = await certificateEmail(address);
    mkdirSync(EMAILS, { recursive: true });
    writeFileSync(new URL(`certificate-${language}-${device}.txt`, EMAILS), text);
    expect(text).toContain('North Yard');
    expect(text).toContain(
      'Clinker Software LLC, 30 E Broadway, Suite 203, Salt Lake City, UT 84111',
    );
    expect(text).toContain(
      language === 'es'
        ? '¿No quiere recibir estos correos? Darse de baja: '
        : "Don't want these emails? Unsubscribe: ",
    );
    const upload = pathOf(text, /https?:\/\/\S+\/c\/[A-Za-z0-9_-]+/);
    const stop = pathOf(text, /https?:\/\/\S+\/certificates\/stop\/[A-Za-z0-9_-]+/);

    // The upload page, in the language of the last visit: a first name and
    // the site's name, the file and its date. Nothing else.
    await useLanguage(page, language === 'es' ? 'en' : 'es');
    await page.goto(upload);
    await expect(
      page.getByRole('heading', { level: 1, name: c['certificate.title'] }),
    ).toBeVisible();
    await expect(
      page.getByText(fill(c['certificate.hello'], { name, site: 'North Yard' })),
    ).toBeVisible();
    // The token leaves the address bar once read.
    expect(new URL(page.url()).pathname).toBe('/c');
    await expect(page.getByText('Contratista')).toHaveCount(0);
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await buttonsAreBigEnough(page);
    await shot(page, `upload-${language}`);

    // Nothing chosen: said, and nothing sent.
    await page.getByRole('button', { name: c['certificate.save'] }).click();
    await expect(
      page.getByText(CATALOG[language]['document.fileRequired'], { exact: true }),
    ).toBeVisible();
    await page.getByLabel(CATALOG[language]['document.file']).setInputFiles(certificatePhoto());
    await page.getByLabel(CATALOG[language]['document.expiresOn']).fill(dayFromToday(400));
    await page.getByRole('button', { name: c['certificate.save'] }).click();
    await expect(
      page.getByRole('heading', { level: 1, name: fill(c['certificate.done.title'], { name }) }),
    ).toBeVisible();
    await screenIsSound(page);
    await shot(page, `upload-done-${language}`);

    // Opened again: used.
    await page.goto(upload);
    await expect(
      page.getByRole('heading', { level: 1, name: c['certificate.used.title'] }),
    ).toBeVisible();

    // The opt-out: one button, then the confirmation, in the email's language.
    await page.goto(stop);
    await expect(page.locator('html')).toHaveAttribute('lang', language);
    await screenIsSound(page);
    await buttonsAreBigEnough(page);
    await shot(page, `stop-${language}`);
    await page
      .getByRole('button', {
        name: language === 'es' ? 'Dejar de recibirlos' : 'Stop these emails',
      })
      .click();
    await expect(
      page.getByRole('heading', {
        level: 1,
        name: language === 'es' ? 'Se dio de baja' : 'You’re unsubscribed',
      }),
    ).toBeVisible();
    await screenIsSound(page);
    await shot(page, `stop-done-${language}`);
  });

  test(`${language}: the owner turns contractor emails off and on in Setup`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const device = info.project.name;
    await useLanguage(page, language);
    await signUpSiteByRequest(page, `certificate-setting-${language}-${device}`);
    await page.goto('/app/setup#emails');
    const emails = page.locator('#emails');
    const toggle = emails.getByRole('switch', { name: m['emails.contractor'] });
    await expect(toggle).toBeChecked();
    await expect(emails.getByText(m['emails.contractorHint'])).toBeVisible();
    await screenIsSound(page);
    await shot(page, `setting-${language}`, emails);
    await toggle.click();
    await expect(toggle).not.toBeChecked();
    await page.reload();
    await expect(
      page.locator('#emails').getByRole('switch', { name: m['emails.contractor'] }),
    ).not.toBeChecked();
    await page.locator('#emails').getByRole('switch', { name: m['emails.contractor'] }).click();
    await expect(
      page.locator('#emails').getByRole('switch', { name: m['emails.contractor'] }),
    ).toBeChecked();
  });
}
