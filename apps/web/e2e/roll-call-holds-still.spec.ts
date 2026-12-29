// Roll call holds still under a finger (decision 0018): On site's Roll call
// button is where the page first drew it, whatever arrives after. A button
// that moves between a press and its release takes no tap, and a warden who
// opens the app and taps at once must reach the roll call. The list is slowed
// here, so it arrives after the button is drawn.
import type { Page } from '@playwright/test';
import type { EntryConfig } from '@app/shared';
import { expect, test } from './test.ts';
import { signUpSiteByRequest, type Site } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

/** A guest signs in the way the visitor's phone sends it. */
async function guestArrives(page: Page, site: Site, first: string, ip: string) {
  const token = site.qrPath.split('/').at(-1) ?? '';
  const origin = new URL(page.url()).origin;
  const config = (await (await page.request.get(`/api/entry/${token}`)).json()) as EntryConfig;
  const guest = config.visitorTypes.find((v) => v.key === 'guest');
  if (!guest) throw new Error('no guest');
  const res = await page.request.post(`/api/entry/${token}/visits`, {
    headers: { origin, 'x-forwarded-for': ip },
    data: {
      visitorTypeId: guest.id,
      language: 'en',
      person: { firstName: first, lastName: 'Still', phone: '435 851 0275' },
      answers: { illness: 'no' },
      signatures: guest.agreements.map((a) => ({
        revisionId: a.revisionId,
        contentHash: a.contentHash.en ?? '',
        signedName: `${first} Still`,
      })),
    },
  });
  expect(((await res.json()) as { outcome: string }).outcome).toBe('signed_in');
}

const SIZES = [
  { width: 320, height: 640 },
  { width: 390, height: 844 },
  { width: 1280, height: 800 },
];

for (const language of ['en', 'es'] as const)
  for (const someone of [true, false])
    test(`in ${language}, ${someone ? 'with someone on site' : 'with nobody on site'}, Roll call stays where it was first drawn`, async ({
      page,
    }, info) => {
      const m = CATALOG[language];
      await useLanguage(page, language);
      await page.goto('/');
      const label = `still-${language}-${someone ? 'one' : 'none'}-${info.project.name}`;
      const site = await signUpSiteByRequest(page, label);
      if (someone)
        await guestArrives(
          page,
          site,
          'Ana',
          `10.244.${String(info.project.name.length)}.${language === 'en' ? '1' : '2'}`,
        );
      // The list answers late: the button is on screen first.
      await page.route('**/api/staff/on-site', async (route) => {
        await new Promise((resolve) => setTimeout(resolve, 1500));
        await route.continue();
      });
      const rollCall = page.getByRole('link', { name: m['rollCall.start'], exact: true });
      const loaded = page.getByText(
        new RegExp(`^${m['onSite.count'].replace('{n}', someone ? '1' : '0')}`),
      );
      for (const size of SIZES) {
        await page.setViewportSize(size);
        await page.goto('/app');
        await expect(rollCall).toBeVisible();
        await expect(loaded).toHaveCount(0);
        const before = await rollCall.boundingBox();
        await expect(loaded).toBeVisible();
        const after = await rollCall.boundingBox();
        expect(after, `Roll call at ${String(size.width)}px`).toEqual(before);
      }
    });
