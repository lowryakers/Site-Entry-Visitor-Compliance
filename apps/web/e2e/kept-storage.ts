// What a visitor's own phone may keep (decisions 0021, 0081, 0091), checked
// the same way everywhere:
// - The site's form kept for a visit with no signal must be exactly the form
//   the server publishes for that link, so nothing else can hide inside it.
// - Every other stored value names no question at all: no answer, no key.
import { isDeepStrictEqual } from 'node:util';
import type { Page } from '@playwright/test';

const FORM = 'entrisa:kiosk:config:';

/** Every value in localStorage and sessionStorage, by key. */
export const storedOnPhone = (page: Page) =>
  page.evaluate(() =>
    [localStorage, sessionStorage].flatMap((store) =>
      Object.keys(store).map((k) => ({ k, v: store.getItem(k) ?? '' })),
    ),
  );

/**
 * What breaks the rule, in words; empty when nothing does. `questions` are the
 * site's question keys.
 */
export async function answerProblems(page: Page, questions: string[]): Promise<string[]> {
  const problems: string[] = [];
  const stored = await storedOnPhone(page);
  for (const { k, v } of stored) {
    if (k.startsWith(FORM)) {
      const token = k.slice(FORM.length);
      const published = (await (await page.request.get(`/api/entry/${token}`)).json()) as unknown;
      if (!isDeepStrictEqual(JSON.parse(v), published))
        problems.push(`the kept form for ${token} is not the form the server publishes`);
      continue;
    }
    const text = `${k}=${v}`.toLowerCase();
    for (const q of questions)
      if (text.includes(q.toLowerCase())) problems.push(`${k} names the question ${q}`);
  }
  return problems;
}
