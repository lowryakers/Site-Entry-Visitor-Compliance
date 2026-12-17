// Nothing of the screening questions is kept on a device (decision 0021),
// with the one exception a kiosk needs to sign people in with no signal
// (decision 0090): its kept form, entrisa:kiosk:config:<token>. Lowry's rule
// (December 15), shared by every suite that checks this:
//
// - the kept form must equal, exactly, the form the server serves for that
//   link: nothing else can hide inside it;
// - everywhere else (localStorage, sessionStorage, IndexedDB), no question's
//   key or wording;
// - a kept sign-in's screening is only "passed" or "stopped", never which
//   question stopped it.
import type { Page } from '@playwright/test';
import { expect } from './test.ts';

const FORM = 'entrisa:kiosk:config:';
const QUEUE = 'entrisa:kiosk:queue:';

interface Question {
  key: string;
  label: { en: string; es?: string | undefined };
}

/** Every stored entry on the page's origin, as "where=value" text. */
async function storedEntries(page: Page): Promise<{ where: string; text: string }[]> {
  return page.evaluate(async () => {
    const out: { where: string; text: string }[] = [];
    for (const [name, store] of [
      ['localStorage', localStorage],
      ['sessionStorage', sessionStorage],
    ] as const)
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i) ?? '';
        out.push({ where: `${name}:${k}`, text: store.getItem(k) ?? '' });
      }
    for (const info of await indexedDB.databases()) {
      if (!info.name) continue;
      const name = info.name;
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const r = indexedDB.open(name);
        r.onsuccess = () => {
          resolve(r.result);
        };
        r.onerror = () => {
          reject(new Error(`open ${name}`));
        };
      });
      for (const storeName of [...db.objectStoreNames]) {
        const [keys, values] = await Promise.all(
          (['getAllKeys', 'getAll'] as const).map(
            (m) =>
              new Promise<unknown[]>((resolve) => {
                const r = db.transaction(storeName).objectStore(storeName)[m]();
                r.onsuccess = () => {
                  resolve(r.result);
                };
              }),
          ),
        );
        out.push({
          where: `indexedDB:${name}/${storeName}`,
          text: JSON.stringify({ keys, values }),
        });
      }
      db.close();
    }
    return out;
  });
}

/** Fails if anything of these questions is kept on the device, beyond the exact kept form. */
export async function expectNoScreeningKept(page: Page, questions: readonly Question[]) {
  const entries = await storedEntries(page);
  for (const e of entries) {
    const formToken = e.where.startsWith(`localStorage:${FORM}`)
      ? e.where.slice(`localStorage:${FORM}`.length)
      : null;
    if (formToken !== null) {
      // The kept form: exactly what the server serves for this link, nothing more.
      const served = (await (
        await page.request.get(`/api/entry/${encodeURIComponent(formToken)}`)
      ).json()) as unknown;
      expect(JSON.parse(e.text) as unknown, `${e.where} is not the served form`).toEqual(served);
      continue;
    }
    const text = e.text.toLowerCase();
    for (const q of questions) {
      expect(text, `${e.where} names the question ${q.key}`).not.toContain(
        `"${q.key.toLowerCase()}"`,
      );
      for (const label of [q.label.en, q.label.es])
        if (label)
          expect(text, `${e.where} holds a question's words`).not.toContain(label.toLowerCase());
    }
    if (e.where.startsWith(`localStorage:${QUEUE}`))
      for (const kept of JSON.parse(e.text) as { request: Record<string, unknown> }[])
        expect(['passed', 'stopped'], `${e.where}: screening outcome`).toContain(
          kept.request.screening,
        );
  }
}
