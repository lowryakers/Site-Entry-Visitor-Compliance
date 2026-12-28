// TEMPORARY (fix/webkit-seek-to-end): what the player reported at each skip.
// Removed before the PR is reviewed.
import type { Page, TestInfo } from '@playwright/test';
import { expect } from './test.ts';

export function installSeekDiag(): void {
  const w = window as { seekDiag?: string[]; seekDiagFull?: boolean };
  if (w.seekDiag) return;
  const log: string[] = [];
  w.seekDiag = log;
  // Duration and seekable are read only from the test's skip on: read before
  // the metadata, seekable makes WebKit's GStreamer player keep a duration of 0.
  const t0 = performance.now();
  const ms = () => `+${String(Math.round(performance.now() - t0))}ms`;
  const ranges = (r: TimeRanges) => {
    const s: string[] = [];
    for (let i = 0; i < r.length; i++) s.push(`${r.start(i).toFixed(3)}-${r.end(i).toFixed(3)}`);
    return `[${s.join(',')}]`;
  };
  const d = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'currentTime');
  if (!d?.get || !d.set) return;
  const get = d.get;
  const set = d.set;
  const st = (m: HTMLMediaElement) =>
    `raw=${(get.call(m) as number).toFixed(3)} rs=${String(m.readyState)} ns=${String(m.networkState)} seeking=${String(m.seeking)} paused=${String(m.paused)}` +
    (w.seekDiagFull && m.readyState > 0
      ? ` dur=${String(m.duration)} seekable=${ranges(m.seekable)} buffered=${ranges(m.buffered)}`
      : '');
  Object.defineProperty(HTMLMediaElement.prototype, 'currentTime', {
    configurable: true,
    get(this: HTMLMediaElement) {
      return get.call(this) as number;
    },
    set(this: HTMLMediaElement, value: number) {
      log.push(`${ms()} set ${String(value)} before ${st(this)}`);
      set.call(this, value);
      log.push(`${ms()}   after ${st(this)}`);
    },
  });
  for (const n of [
    'loadstart',
    'durationchange',
    'loadedmetadata',
    'loadeddata',
    'canplay',
    'canplaythrough',
    'seeking',
    'seeked',
    'play',
    'playing',
    'pause',
    'waiting',
    'suspend',
    'stalled',
    'emptied',
  ])
    window.addEventListener(
      n,
      (e) => {
        if (e.target instanceof HTMLMediaElement) log.push(`${ms()} ${n} ${st(e.target)}`);
      },
      true,
    );
}

/** The test's own skip and its check, with the player's log printed around it. */
export async function diagnosedSkip(
  page: Page,
  info: TestInfo,
  to: number | 'end',
  expected: string,
) {
  const at = await page.locator('video').evaluate((e: HTMLVideoElement, t: number | 'end') => {
    (window as { seekDiagFull?: boolean }).seekDiagFull = true;
    const r = e.seekable;
    const b = e.buffered;
    const pre = `rs=${String(e.readyState)} ns=${String(e.networkState)} dur=${String(e.duration)} seekable=${r.length ? `${String(r.start(0))}-${String(r.end(0))}` : 'none'} buffered=${b.length ? `${String(b.start(0))}-${String(b.end(b.length - 1))}` : 'none'}`;
    e.currentTime = t === 'end' ? e.duration : t;
    return pre;
  }, to);
  let ok = false;
  try {
    await expect(page.getByTestId('video-status')).toHaveText(expected);
    ok = true;
  } finally {
    const log = await page
      .evaluate(() => (window as { seekDiag?: string[] }).seekDiag ?? [])
      .catch(() => []);
    console.log(
      `SEEKDIAG ${ok ? 'PASS' : 'FAIL'} ${info.project.name} r${String(info.repeatEachIndex)} "${info.title}" at skip: ${at}`,
    );
    if (!ok) for (const line of log) console.log(`SEEKDIAG   ${line}`);
  }
}
