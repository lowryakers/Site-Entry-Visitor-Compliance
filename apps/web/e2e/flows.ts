// Steps shared by the browser suites: setting the language, checking a screen,
// answering a pack's question, drawing a signature.
import { expect, type Page } from '@playwright/test';
import { localize, type Language } from '@app/shared/locale';
import { shownQuestions } from '@app/shared/rules';
import type { Pack } from '@app/shared';
import { CATALOG } from './packs.ts';
import { expectAccessible, expectNoHorizontalScroll } from './support.ts';

type PackQuestion = Pack['visitorTypes'][number]['questions'][number];

export async function useLanguage(page: Page, language: Language) {
  await page.addInitScript((lang) => {
    localStorage.setItem('language', lang);
  }, language);
}

export async function screenIsSound(page: Page) {
  await expectAccessible(page);
  await expectNoHorizontalScroll(page);
}

/** Answers one question the way the generated suites always do; returns the answer given. */
export async function answer(page: Page, q: PackQuestion, language: Language): Promise<string> {
  const label = localize(q.label, language);
  const m = CATALOG[language];
  switch (q.type) {
    case 'text':
      await page.getByLabel(label).fill('Line 3');
      return 'Line 3';
    case 'yes_no': {
      const value = q.allowedAnswer ?? 'no';
      await page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: value === 'yes' ? m['questions.yes'] : m['questions.no'] })
        .check();
      return value;
    }
    case 'choice': {
      const first = q.options[0];
      if (!first) throw new Error(`${q.key} has no options`);
      await page
        .getByRole('group', { name: label })
        .getByRole('radio', { name: localize(first.label, language) })
        .check();
      return first.value;
    }
  }
}

/**
 * Draws a stroke the way the device delivers it: touch pointer events on a
 * phone, mouse pointer events otherwise. Playwright's simulated mouse produces
 * no pointer events at all in WebKit's iPhone mode, so it cannot stand in for
 * a finger there.
 */
export async function drawSignature(page: Page, pointerType: 'touch' | 'mouse') {
  const pad = page.locator('svg[role="img"]');
  const box = await pad.boundingBox();
  if (!box) throw new Error('signature pad is not visible');
  const points = [
    [0.15, 0.6],
    [0.3, 0.3],
    [0.45, 0.7],
    [0.6, 0.35],
    [0.8, 0.6],
  ] as const;
  const at = ([x, y]: readonly [number, number]) => ({
    pointerId: 7,
    pointerType,
    isPrimary: true,
    bubbles: true,
    cancelable: true,
    buttons: 1,
    clientX: box.x + box.width * x,
    clientY: box.y + box.height * y,
  });
  const [start, ...rest] = points;
  await pad.dispatchEvent('pointerdown', at(start));
  for (const p of rest) await pad.dispatchEvent('pointermove', at(p));
  await pad.dispatchEvent('pointerup', { ...at(points[points.length - 1] ?? start), buttons: 0 });
  // Fail here, at the drawing, if the pad did not record a stroke.
  await expect(pad.locator('path')).toHaveAttribute('d', /L/);
}

/** Answers each question as it appears: a conditional one only once its condition is met. */
export async function answerAll(
  page: Page,
  questions: readonly PackQuestion[],
  language: Language,
) {
  const answers: Record<string, string> = {};
  for (const q of questions) {
    if (shownQuestions(questions, answers).includes(q))
      answers[q.key] = await answer(page, q, language);
  }
}
