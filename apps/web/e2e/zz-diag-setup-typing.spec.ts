// TEMPORARY diagnostic (removed before review): natural-timing typing into
// Setup's Hosts and Team forms, many times, with in-page event records.
import type { Response } from '@playwright/test';
import { expect, test } from './test.ts';
import { signUpSite } from './accounts.ts';
import { useLanguage } from './flows.ts';
import { CATALOG } from './packs.ts';

const m = CATALOG.en;
const ROUNDS = Number(process.env.DIAG_ROUNDS ?? 100);

test('diag: typing into Setup at natural speed', async ({ page }, info) => {
  test.setTimeout(ROUNDS * 4000 + 60_000);
  await useLanguage(page, 'en');
  await signUpSite(page, `diag-${info.project.name}`);
  await page.addInitScript(() => {
    const t0 = performance.now();
    const log: string[] = [];
    (window as unknown as { __log: string[] }).__log = log;
    const name = (el: EventTarget | null) => {
      if (!(el instanceof HTMLElement)) return el === null ? 'null' : 'other';
      const label = (el as HTMLInputElement).labels?.[0]?.innerText ?? el.tagName;
      return `${el.tagName}[${label.slice(0, 24)}]`;
    };
    const at = () => (performance.now() - t0).toFixed(0);
    for (const type of [
      'beforeinput',
      'input',
      'change',
      'focusin',
      'focusout',
      'compositionstart',
      'compositionend',
      'select',
    ])
      document.addEventListener(
        type,
        (e) => {
          const v = (e.target as HTMLInputElement).value;
          log.push(
            `${at()} ${type} ${name(e.target)} v=${JSON.stringify(v)} trusted=${e.isTrusted} active=${name(document.activeElement)}`,
          );
        },
        true,
      );
    new MutationObserver((records) => {
      for (const r of records) {
        for (const n of r.removedNodes)
          if (n instanceof Element && (n.matches('input,form') || n.querySelector('input')))
            log.push(
              `${at()} removed ${n.tagName} with ${n.querySelectorAll('input').length} inputs from ${name(r.target)}`,
            );
        for (const n of r.addedNodes)
          if (n instanceof Element && (n.matches('input,form') || n.querySelector('input')))
            log.push(
              `${at()} added ${n.tagName} with ${n.querySelectorAll('input').length} inputs to ${name(r.target)}`,
            );
        if (r.type === 'attributes' && r.target instanceof HTMLInputElement)
          log.push(`${at()} attr ${r.attributeName} on ${name(r.target)}`);
      }
    }).observe(document, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['value', 'disabled'],
    });
  });
  let lost = 0;
  for (let round = 0; round < ROUNDS; round++) {
    const responses: string[] = [];
    const t0 = Date.now();
    const onResponse = (r: Response) => {
      const p = new URL(r.url()).pathname;
      if (p.startsWith('/api/'))
        responses.push(`${Date.now() - t0} ${r.request().method()} ${p} ${r.status()}`);
    };
    page.on('response', onResponse);
    const steps: string[] = [];
    await page.goto('/app/setup');
    await expect(page.getByRole('heading', { name: m['hosts.title'] })).toBeVisible();
    const fields = [
      [m['hosts.name'], 'Luz Ortega'],
      [m['hosts.email'], `luz-${round}@example.com`],
      [m['team.name'], 'Pat Lee'],
      [m['team.email'], `pat-${round}@example.com`],
    ] as const;
    for (const [label, value] of fields) {
      steps.push(`${Date.now() - t0} fill ${label}`);
      await page.getByLabel(label).fill(value);
      steps.push(`${Date.now() - t0} filled ${label}`);
    }
    const values = await Promise.all(fields.map(([label]) => page.getByLabel(label).inputValue()));
    const bad = fields.filter(([, v], i) => values[i] !== v);
    const hostsOn = await page.getByRole('button', { name: m['hosts.add'] }).isEnabled();
    const teamOn = await page.getByRole('button', { name: m['team.invite'] }).isEnabled();
    if (bad.length || !hostsOn || !teamOn) {
      lost++;
      const log = await page.evaluate(() => (window as unknown as { __log: string[] }).__log);
      console.log(
        `DIAG-LOST round ${round} on ${info.project.name}: values=${JSON.stringify(values)} hostsOn=${hostsOn} teamOn=${teamOn}`,
      );
      console.log(['steps:', ...steps, 'responses:', ...responses, 'page log:', ...log].join('\n'));
    }
    page.off('response', onResponse);
  }
  console.log(`DIAG-SUMMARY ${info.project.name}: ${lost} of ${ROUNDS} rounds lost typing`);
  expect(lost).toBe(0);
});
