// A certificate that travels with the contractor (decision 0096). On the
// visitor's own phone, the insurance certificate given at one site is kept
// (the file and its expiry, nothing else) and offered at another Entrisa
// site: one tap sends it as that site's own copy through the normal upload.
// Checked here: what is kept and nothing more; nothing of the first site is
// sent to the second, and no signature or agreement goes with it; never kept
// or offered on a kiosk; never offered once expired by the site's own date;
// "Forget my files" leaves nothing on the phone.
import { mkdirSync } from 'node:fs';
import type { Page, Request } from '@playwright/test';
import type { Language } from '@app/shared/locale';
import { expect, test } from './test.ts';
import { signUpSiteByRequest, type Site } from './accounts.ts';
import {
  answerAll,
  certificatePhoto,
  dayFromToday,
  fillContact,
  screenIsSound,
  targetsFitTheDevice,
  toFullForm,
  useLanguage,
} from './flows.ts';
import { expectNoScreeningKept } from './kept-storage.ts';
import { CATALOG, PACKS } from './packs.ts';
import { filesEn } from '../src/i18n/files-en.ts';
import { filesEs } from '../src/i18n/files-es.ts';

const FILES = { en: filesEn, es: filesEs } as const;
const BUCKET_ORIGIN = 'http://127.0.0.1:4900';
const contractor = PACKS.find((p) => p.id === 'starter')?.visitorTypes.find(
  (t) => t.key === 'contractor',
);
if (!contractor) throw new Error('starter pack has no contractor');
const SHOTS = new URL('../.e2e/screenshots/', import.meta.url);

async function shot(page: Page, name: string) {
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({
    path: new URL(`${name}-${test.info().project.name}.png`, SHOTS).pathname,
    fullPage: true,
  });
}

// A visitor's own phone: the Android and iPhone projects (a kiosk link is
// opened from them below), not the kiosk tablet's project.
test.beforeEach(() => {
  test.skip(test.info().project.name === 'tablet-kiosk', 'a visitor’s own phone');
});

/** From the site's link to its document step, as a contractor. */
async function upToDocument(page: Page, path: string, language: Language) {
  const m = CATALOG[language];
  const type = page.getByRole('button', { name: contractor?.name[language] ?? '' });
  await page.goto(path);
  await toFullForm(page, language, type);
  await type.click();
  await page.getByLabel(m['details.firstName']).fill('Rosa');
  await page.getByLabel(m['details.lastName']).fill('Diaz');
  // With an email, the site issues a returning token (decision 0035): the
  // means of reusing agreements, which must never go to another site.
  await fillContact(page, language, { email: 'rosa.diaz@example.com' });
  await answerAll(page, contractor?.questions ?? [], language);
  await page.getByRole('button', { name: m['common.continue'] }).click();
  await expect(page.getByRole('heading', { name: m['document.insurance.title'] })).toBeVisible();
}

async function giveFile(page: Page, language: Language, expiresOn: string) {
  const m = CATALOG[language];
  await page.getByLabel(m['document.file']).setInputFiles(certificatePhoto());
  await page.getByLabel(m['document.expiresOn']).fill(expiresOn);
  await page.getByRole('button', { name: m['common.continue'] }).click();
}

/** Every agreement signed fresh: none is ever covered from another site. */
async function signAll(page: Page, language: Language) {
  const m = CATALOG[language];
  for (let i = 0; i < (contractor?.agreements.length ?? 0); i++) {
    await expect(page.getByRole('button', { name: m['agreement.sign'] })).toBeVisible();
    await page.getByLabel(m['agreement.typedOnly']).check();
    await page.getByRole('button', { name: m['agreement.sign'] }).click();
  }
}

/** What the phone keeps for other sites, read straight from IndexedDB. */
const keptOnPhone = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<{ fields: string[]; kind: string; expiresOn: string; bytes: number }[]>(
        (resolve, reject) => {
          const open = indexedDB.open('entrisa-phone-files', 1);
          open.onupgradeneeded = () => {
            open.result.createObjectStore('files');
          };
          open.onerror = () => {
            reject(open.error ?? new Error('IndexedDB'));
          };
          open.onsuccess = () => {
            const db = open.result;
            const all = db.transaction('files', 'readonly').objectStore('files').getAll();
            all.onsuccess = () => {
              db.close();
              resolve(
                (all.result as Record<string, unknown>[]).map((v) => ({
                  fields: Object.keys(v).sort(),
                  kind: String(v.kind),
                  expiresOn: String(v.expiresOn),
                  bytes: v.bytes instanceof ArrayBuffer ? v.bytes.byteLength : -1,
                })),
              );
            };
          };
        },
      ),
  );

/** The per-site document tokens and anything else about files in localStorage. */
const fileKeysInLocalStorage = (page: Page) =>
  page.evaluate(() =>
    Object.keys(localStorage).filter(
      (k) => k.startsWith('document:') || k.includes('file') || k.includes('certificate'),
    ),
  );

const tokenOf = (site: Site) => site.qrPath.split('/').pop() ?? '';

const longDate = (language: Language, day: string) =>
  new Intl.DateTimeFormat(language, { dateStyle: 'long', timeZone: 'UTC' }).format(
    new Date(`${day}T00:00:00Z`),
  );

/** A day (YYYY-MM-DD) in a time zone, `days` from now. */
const dayIn = (zone: string, days = 0) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(
    new Date(Date.now() + days * 86_400_000),
  );

for (const language of ['en', 'es'] as const) {
  test(`${language}: kept at one site, offered at another, sent as its own copy; nothing else goes with it`, async ({
    page,
  }, info) => {
    const m = CATALOG[language];
    const f = FILES[language];
    await useLanguage(page, language);
    const a = await signUpSiteByRequest(page, `travel-a-${language}-${info.project.name}`);
    const b = await signUpSiteByRequest(page, `travel-b-${language}-${info.project.name}`);
    const expiresOn = dayFromToday(200);

    // Site A: a new certificate, and the agreements signed.
    const sentToA: Request[] = [];
    page.on('request', (r) => {
      if (r.url().includes(tokenOf(a))) sentToA.push(r);
    });
    await upToDocument(page, a.qrPath, language);
    await giveFile(page, language, expiresOn);
    await signAll(page, language);
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    // The pass says what is kept, with a visible "Forget my files".
    await expect(page.getByText(f['files.insurance.kept'])).toBeVisible();
    await expect(page.getByRole('button', { name: f['files.forget'] })).toBeVisible();
    await screenIsSound(page);
    await shot(page, `kept-pass-${language}`);
    // Kept: the file and its expiry, nothing else (no site, pass, token or signature).
    await expect.poll(() => keptOnPhone(page)).toHaveLength(1);
    const [kept] = await keptOnPhone(page);
    expect(kept?.fields).toEqual(['bytes', 'expiresOn', 'kind', 'type']);
    expect(kept).toMatchObject({ kind: 'insurance', expiresOn });
    expect(kept?.bytes).toBeGreaterThan(0);
    // Nothing of the screening questions sits beside it (decision 0021).
    await expectNoScreeningKept(page, contractor.questions);

    // Everything of A's the phone knows: none of it may reach B.
    const signInA = sentToA.find((r) => r.method() === 'POST' && r.url().endsWith('/visits'));
    const bodyA = JSON.parse(signInA?.postData() ?? '{}') as {
      documents?: { uploadId?: string }[];
      signatures?: { revisionId: string; drawing?: string }[];
    };
    const passA = new URL(page.url()).pathname.split('/').pop() ?? '';
    const local = await page.evaluate(() => {
      const all: Record<string, string> = {};
      for (const k of Object.keys(localStorage)) all[k] = localStorage.getItem(k) ?? '';
      return all;
    });
    expect(local[`returning:${tokenOf(a)}`], 'A issued a returning token').toBeTruthy();
    const fromA = [
      tokenOf(a),
      passA,
      bodyA.documents?.[0]?.uploadId ?? 'no upload id',
      ...(bodyA.signatures ?? []).map((s) => s.revisionId),
      ...Object.entries(local)
        .filter(([k]) => k.endsWith(tokenOf(a)) || k.includes(`:${tokenOf(a)}:`))
        .map(([, v]) => v)
        .filter((v) => v.length >= 16 && !v.startsWith('{') && !v.startsWith('[')),
    ];
    expect(fromA.length).toBeGreaterThanOrEqual(4);

    // Site B: the offer, in place of a file and a date.
    const sentAtB: Request[] = [];
    page.on('request', (r) => {
      sentAtB.push(r);
    });
    await upToDocument(page, b.qrPath, language);
    await expect(page.getByRole('status')).toContainText(
      f['files.insurance.offer'].replace('{date}', longDate(language, expiresOn)),
    );
    await screenIsSound(page);
    await targetsFitTheDevice(page);
    await shot(page, `kept-offer-${language}`);
    // One tap: a new upload to B's own bucket slot, then B's agreements, all to sign.
    await page.getByRole('button', { name: f['files.use'] }).click();
    await signAll(page, language);
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();

    const ticketB = sentAtB.find(
      (r) => r.method() === 'POST' && r.url().endsWith(`/api/entry/${tokenOf(b)}/uploads`),
    );
    expect(JSON.parse(ticketB?.postData() ?? '{}')).toMatchObject({ kind: 'insurance', expiresOn });
    expect(
      sentAtB.some((r) => r.method() === 'PUT' && r.url().startsWith(BUCKET_ORIGIN)),
      'the file went to the bucket again, for B',
    ).toBe(true);
    const signInB = sentAtB.find(
      (r) => r.method() === 'POST' && r.url().endsWith(`/api/entry/${tokenOf(b)}/visits`),
    );
    const bodyB = JSON.parse(signInB?.postData() ?? '{}') as {
      documents?: { uploadId?: string }[];
      signatures?: { revisionId: string }[];
      returningToken?: string;
    };
    expect(bodyB.documents?.[0]?.uploadId).toBeTruthy();
    expect(bodyB.returningToken).toBeUndefined();
    expect(bodyB.signatures?.length).toBe(contractor.agreements.length);
    // Nothing of A's in any request made at B: address or body.
    const leaks = sentAtB.flatMap((r) => {
      const text = `${r.method()} ${r.url()} ${r.method() === 'PUT' ? '' : (r.postData() ?? '')}`;
      return fromA.filter((v) => text.includes(v)).map((v) => `${r.method()} ${r.url()}: ${v}`);
    });
    expect(leaks).toEqual([]);

    // "Forget my files" on the pass: nothing about files is left on the phone.
    await page.getByRole('button', { name: f['files.forget'] }).click();
    await expect(page.getByText(f['files.forgotten'])).toBeVisible();
    expect(await keptOnPhone(page)).toEqual([]);
    expect(await fileKeysInLocalStorage(page)).toEqual([]);
    await screenIsSound(page);
  });
}

test('"Forget my files" from the offer: the form, and nothing kept on the phone', async ({
  page,
}, info) => {
  const m = CATALOG.es;
  const f = FILES.es;
  await useLanguage(page, 'es');
  const a = await signUpSiteByRequest(page, `forget-a-${info.project.name}`);
  const b = await signUpSiteByRequest(page, `forget-b-${info.project.name}`);
  await upToDocument(page, a.qrPath, 'es');
  await giveFile(page, 'es', dayFromToday(90));
  await signAll(page, 'es');
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect.poll(() => keptOnPhone(page)).toHaveLength(1);
  expect(await fileKeysInLocalStorage(page)).toHaveLength(1); // A's document token

  await upToDocument(page, b.qrPath, 'es');
  await page.getByRole('button', { name: f['files.forget'] }).click();
  await expect(page.getByText(f['files.forgotten'])).toBeVisible();
  await expect(page.getByLabel(m['document.file'])).toBeVisible();
  expect(await keptOnPhone(page)).toEqual([]);
  expect(await fileKeysInLocalStorage(page)).toEqual([]);
  await screenIsSound(page);
  await shot(page, 'kept-forgotten-es');
  // Back at A, the certificate on file is no longer offered either: asked for again.
  await upToDocument(page, a.qrPath, 'es');
  await expect(page.getByLabel(m['document.file'])).toBeVisible();
  await expect(page.getByRole('button', { name: m['document.useOnFile'] })).toHaveCount(0);
});

test('on a kiosk nothing is kept and nothing is offered', async ({ page }, info) => {
  const m = CATALOG.en;
  const f = FILES.en;
  await useLanguage(page, 'en');
  const a = await signUpSiteByRequest(page, `kiosk-a-${info.project.name}`);
  await signUpSiteByRequest(page, `kiosk-b-${info.project.name}`);
  // Signed in as B's owner: B's tablet link.
  const points = await page.request.post('/api/staff/entry-points/kiosk', {
    headers: { origin: new URL(info.project.use.baseURL ?? '').origin },
  });
  expect(points.status()).toBe(200);
  const kioskUrl = ((await points.json()) as { kind: string; url: string | null }[]).find(
    (p) => p.kind === 'kiosk',
  )?.url;
  if (!kioskUrl) throw new Error('no kiosk link');

  // A file kept on this browser from a phone sign-in at A.
  const expiresOn = dayFromToday(150);
  await upToDocument(page, a.qrPath, 'en');
  await giveFile(page, 'en', expiresOn);
  await signAll(page, 'en');
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect.poll(() => keptOnPhone(page)).toHaveLength(1);

  // B's kiosk: the offer's code is never fetched, and the file field is asked as always.
  const fetched: string[] = [];
  page.on('request', (r) => {
    if (/\/assets\/(KeptFile|kept-files)-/.test(r.url())) fetched.push(r.url());
  });
  await upToDocument(page, new URL(kioskUrl).pathname, 'en');
  await page.waitForLoadState('networkidle');
  await expect(page.getByRole('button', { name: f['files.use'] })).toHaveCount(0);
  await expect(page.getByLabel(m['document.file'])).toBeVisible();
  // A new file given on the kiosk is not kept: the phone still has only A's.
  await giveFile(page, 'en', dayFromToday(300));
  await signAll(page, 'en');
  await expect(page.getByRole('button', { name: m['kiosk.done.button'] })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await keptOnPhone(page)).toEqual([
    {
      fields: ['bytes', 'expiresOn', 'kind', 'type'],
      kind: 'insurance',
      expiresOn,
      bytes: expect.any(Number),
    },
  ]);
  expect(fetched).toEqual([]);
});

test.describe('expiry by the site’s own date', () => {
  // The phone 25 hours behind the second site: its date is always earlier there.
  test.use({ timezoneId: 'Pacific/Pago_Pago' });

  test('a file current by the phone’s date but expired by the site’s is not offered', async ({
    page,
  }, info) => {
    const m = CATALOG.en;
    const f = FILES.en;
    await useLanguage(page, 'en');
    const behind = 'Pacific/Pago_Pago';
    const ahead = 'Pacific/Kiritimati';
    const a = await signUpSiteByRequest(
      page,
      `zone-a-${info.project.name}`,
      'starter',
      undefined,
      behind,
    );
    const same = await signUpSiteByRequest(
      page,
      `zone-c-${info.project.name}`,
      'starter',
      undefined,
      behind,
    );
    const later = await signUpSiteByRequest(
      page,
      `zone-b-${info.project.name}`,
      'starter',
      undefined,
      ahead,
    );
    // Its last day is today, where the phone and A are.
    const lastDay = dayIn(behind);
    expect(dayIn(ahead) > lastDay).toBe(true);
    await upToDocument(page, a.qrPath, 'en');
    await giveFile(page, 'en', lastDay);
    await signAll(page, 'en');
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    await expect.poll(() => keptOnPhone(page)).toHaveLength(1);

    // A site on the same date: still current, offered.
    await upToDocument(page, same.qrPath, 'en');
    await expect(page.getByRole('button', { name: f['files.use'] })).toBeVisible();

    // A site where that day has passed: not offered, and the phone no longer keeps it.
    await upToDocument(page, later.qrPath, 'en');
    await expect.poll(() => keptOnPhone(page)).toEqual([]);
    await expect(page.getByRole('button', { name: f['files.use'] })).toHaveCount(0);
    await expect(page.getByLabel(m['document.file'])).toBeVisible();
  });
});

test('once expired, a kept certificate is deleted the next time a page opens', async ({
  page,
}, info) => {
  const m = CATALOG.en;
  await useLanguage(page, 'en');
  const a = await signUpSiteByRequest(page, `cleanup-a-${info.project.name}`);
  const zone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone);
  // Its last day is tomorrow, by the site's date.
  const lastDay = dayIn(zone, 1);
  await upToDocument(page, a.qrPath, 'en');
  await giveFile(page, 'en', lastDay);
  await signAll(page, 'en');
  await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
  await expect.poll(() => keptOnPhone(page)).toHaveLength(1);

  // Tomorrow: its last day, still current, still kept.
  await page.clock.install({ time: new Date(Date.now() + 86_400_000) });
  await page.goto(a.qrPath);
  await expect(page.getByRole('heading', { name: m['entry.alreadySignedIn'] })).toBeVisible();
  await page.waitForLoadState('networkidle');
  expect(await keptOnPhone(page)).toHaveLength(1);

  // Two days later the page opens ("You're signed in here", no document step): it is gone.
  await page.clock.setSystemTime(new Date(Date.now() + 2 * 86_400_000));
  await page.goto(a.qrPath);
  await expect(page.getByRole('heading', { name: m['entry.alreadySignedIn'] })).toBeVisible();
  await expect.poll(() => keptOnPhone(page)).toEqual([]);
  // Nothing of the kept file in localStorage either. The site's own on-file
  // token (decision 0016, "document:<site>:<kind>") is the site's record, not
  // the kept file, and stays so the site can say its copy has expired.
  expect((await fileKeysInLocalStorage(page)).filter((k) => !k.startsWith('document:'))).toEqual(
    [],
  );
});

test.describe('two locations of one site', () => {
  // The phone in Pago Pago (UTC−11); the second location in Kiritimati (UTC+14).
  test.use({ timezoneId: 'Pacific/Pago_Pago' });

  test('each location is its own site: offered at the other, expiry by that location’s date', async ({
    page,
  }, info) => {
    const m = CATALOG.en;
    const f = FILES.en;
    await useLanguage(page, 'en');
    const behind = 'Pacific/Pago_Pago';
    const ahead = 'Pacific/Kiritimati';
    const first = await signUpSiteByRequest(
      page,
      `two-loc-${info.project.name}`,
      'starter',
      undefined,
      behind,
    );
    // A second location of the same organization (decision 0095), with its own QR poster.
    const origin = new URL(info.project.use.baseURL ?? '').origin;
    const added = await page.request.post('/api/locations', {
      headers: { origin },
      data: { key: crypto.randomUUID(), name: 'Dock B', timezone: ahead },
    });
    expect(added.status(), await added.text()).toBe(200);
    const { location } = (await added.json()) as { location: { posterEntryPointId: string } };
    const points = (await (await page.request.get('/api/staff/entry-points')).json()) as {
      id: string;
      url: string | null;
    }[];
    const dockB = new URL(points.find((p) => p.id === location.posterEntryPointId)?.url ?? '')
      .pathname;
    expect(dockB).not.toBe(first.qrPath);

    // Current at Dock B for months: given at the first location, offered at Dock B.
    const later = dayIn(behind, 120);
    await upToDocument(page, first.qrPath, 'en');
    await giveFile(page, 'en', later);
    await signAll(page, 'en');
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    await expect.poll(() => keptOnPhone(page)).toHaveLength(1);
    await upToDocument(page, dockB, 'en');
    await expect(page.getByRole('button', { name: f['files.use'] })).toBeVisible();
    await page.getByRole('button', { name: f['files.use'] }).click();
    await signAll(page, 'en');
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();

    // Its last day today at the first location: already over at Dock B.
    await page.getByRole('button', { name: f['files.forget'] }).click();
    await expect(page.getByText(f['files.forgotten'])).toBeVisible();
    await upToDocument(page, first.qrPath, 'en');
    await giveFile(page, 'en', dayIn(behind));
    await signAll(page, 'en');
    await expect(page.getByRole('heading', { name: m['pass.title'] })).toBeVisible();
    await expect.poll(() => keptOnPhone(page)).toHaveLength(1);
    await upToDocument(page, dockB, 'en');
    await expect.poll(() => keptOnPhone(page)).toEqual([]);
    await expect(page.getByRole('button', { name: f['files.use'] })).toHaveCount(0);
    await expect(page.getByLabel(m['document.file'])).toBeVisible();
  });
});
