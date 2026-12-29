// What was on screen when a test failed, on every device. Runs only for a
// failed test: a passing test does none of this work.
//
// For each page the test still had open, it saves a full-page screenshot to
// the test's folder in test-results/ (uploaded with the failed job's report)
// and prints a short summary into the job log, readable without downloading
// anything: the page's path, its visible headings, its visible buttons with
// their state (disabled, outside the viewport, covered by another element),
// what had focus, the state of each video or audio player (decision 0112: a
// player that never moved says why), and the start of its accessibility snapshot. Playwright
// itself writes the first page's full snapshot to error-context.md beside it.
//
// Built-in `screenshot: 'only-on-failure'` is not used: it screenshots every
// page of every context that closes, passing tests included, and throws the
// pictures away when the test passes.
//
// The suites' people and companies are made up. Tokens (links that sign a
// visitor or a staff member in) are left out of what is printed: query values
// and #fragments are dropped, and any long token-like string reads <token>.
import { writeFile } from 'node:fs/promises';
import { relative } from 'node:path';
import type { Page, TestInfo } from '@playwright/test';

const SNAPSHOT_CHARS = 2500;
/** Media events kept per page, and printed (the last ones) on failure. */
export const MEDIA_EVENTS_KEPT = 600;
const MEDIA_EVENTS_SHOWN = 200;
const MAX_PAGES = 4;
const MAX_ITEMS = 25;
/** Each step gets at most this long; a page that stopped answering costs seconds, not the job. */
const STEP_MS = 5000;

/** A sign-in token (32 characters, base64url) or a hex secret; never plain words-joined-by-hyphens. */
const tokenLike = (run: string) => !/^[a-z]+(-[a-z]+)*$/.test(run);
const redact = (text: string) =>
  text.replace(/[A-Za-z0-9_-]{20,}/g, (run) => (tokenLike(run) ? '<token>' : run));

/** The path, with long token-like segments, query values and any #fragment left out. */
function redactUrl(raw: string) {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return redact(raw);
  }
  const path = url.pathname
    .split('/')
    .map((segment) =>
      /^[A-Za-z0-9_-]{16,}$/.test(segment) && tokenLike(segment) ? '<token>' : segment,
    )
    .join('/');
  const keys = [...url.searchParams.keys()];
  return `${path}${keys.length ? `?${keys.map((key) => `${key}=…`).join('&')}` : ''}${url.hash ? '#…' : ''}`;
}

const within = async <T>(work: Promise<T>): Promise<T | string> => {
  let timer: NodeJS.Timeout | undefined;
  try {
    return await Promise.race([
      work,
      new Promise<string>((resolve) => {
        timer = setTimeout(() => {
          resolve(`(no answer within ${String(STEP_MS)}ms)`);
        }, STEP_MS);
      }),
    ]);
  } catch (error) {
    return `(failed: ${(error instanceof Error ? error.message : String(error)).split('\n')[0] ?? ''})`;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Runs in every page from its first script (e2e/test.ts): numbers each video
 * and audio element as it first fires an event, and keeps every media event in
 * order, with the element's state then. Captured on window, ahead of any
 * listener a test adds, so an event a test gate stops is still recorded. On
 * failure, readScreen prints the log and, for each element, whether it is
 * still in the page and which React handlers it holds (decision 0119: a
 * player swapped under a test shows here). It also counts the player's link
 * reloads as SafetyVideo.tsx does: one per error, back to 0 at each timeupdate.
 */
export function recordMediaEvents(kept: number): void {
  const w = window as { mediaLog?: unknown };
  if (w.mediaLog) return;
  const start = performance.now();
  const ids = new WeakMap<HTMLMediaElement, number>();
  const elements: HTMLMediaElement[] = [];
  const events: string[] = [];
  const log = { elements, events, ids, reloads: 0 };
  w.mediaLog = log;
  const names = [
    'loadstart',
    'durationchange',
    'loadedmetadata',
    'loadeddata',
    'progress',
    'canplay',
    'canplaythrough',
    'play',
    'playing',
    'pause',
    'waiting',
    'seeking',
    'seeked',
    'timeupdate',
    'ended',
    'ratechange',
    'volumechange',
    'stalled',
    'suspend',
    'emptied',
    'abort',
    'error',
  ];
  const idOf = (m: HTMLMediaElement) => {
    let id = ids.get(m);
    if (id === undefined) {
      id = elements.push(m);
      ids.set(m, id);
    }
    return id;
  };
  const stamp = () => `+${String(Math.round(performance.now() - start))}ms`;
  const state = (m: HTMLMediaElement) =>
    `at=${m.currentTime.toFixed(3)} ready=${String(m.readyState)}${m.seeking ? ' seeking' : ''}${m.paused ? ' paused' : ''}${m.isConnected ? '' : ' detached'}`;
  const note = (line: string) => {
    events.push(line);
    if (events.length > kept) events.splice(0, events.length - kept);
  };
  // Every play() the page makes, and how it ended. A test's own wrapper
  // installed later (stickPlays, holdSeeks) answers some calls itself; those
  // reach this only when it passes them on.
  const ownPlay = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'play')?.value as (
    this: HTMLMediaElement,
  ) => Promise<void>;
  HTMLMediaElement.prototype.play = function (this: HTMLMediaElement) {
    const id = idOf(this);
    note(`${stamp()} #${String(id)} play() called ${state(this)}`);
    const answer = ownPlay.call(this);
    answer.then(
      () => {
        note(`${stamp()} #${String(id)} play() resolved ${state(this)}`);
      },
      (e: unknown) => {
        const err = e instanceof Error ? `${e.name}: ${e.message}` : String(e);
        note(`${stamp()} #${String(id)} play() rejected ${err} ${state(this)}`);
      },
    );
    return answer;
  };
  for (const name of names)
    window.addEventListener(
      name,
      (e) => {
        const m = e.target;
        if (!(m instanceof HTMLMediaElement)) return;
        if (name === 'error') log.reloads++;
        else if (name === 'timeupdate') log.reloads = 0;
        note(
          `${stamp()} #${String(idOf(m))} ${name} ${state(m)}${m.error ? ` error=${String(m.error.code)}` : ''}`,
        );
      },
      true,
    );
}

interface Screen {
  title: string;
  viewport: string;
  headings: string[];
  buttons: string[];
  focused: string;
  media: string[];
  mediaEvents: string[];
}

/** Runs in the page. */
function readScreen({ max, shownEvents }: { max: number; shownEvents: number }): Screen {
  const visible = (el: Element) =>
    el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden';
  const name = (el: Element) => {
    const label =
      el.getAttribute('aria-label') ??
      (el instanceof HTMLInputElement ? el.value : (el as HTMLElement).innerText);
    return label.replace(/\s+/g, ' ').trim().slice(0, 80);
  };
  const tag = (el: Element) =>
    `${el.tagName.toLowerCase()}${el.id ? `#${el.id}` : ''}${
      typeof el.className === 'string' && el.className.trim()
        ? `.${el.className.trim().split(/\s+/).slice(0, 3).join('.')}`
        : ''
    }`;
  const list = (items: string[]) =>
    items.length > max
      ? [...items.slice(0, max), `… and ${String(items.length - max)} more`]
      : items;

  const headings = [...document.querySelectorAll('h1, h2, h3, h4, h5, h6, [role="heading"]')]
    .filter(visible)
    .map((el) => `${el.tagName.toLowerCase()} "${name(el)}"`);
  const buttons = [
    ...document.querySelectorAll(
      'button, [role="button"], input[type="submit"], input[type="button"]',
    ),
  ]
    .filter(visible)
    .map((el) => {
      const notes: string[] = [];
      if ((el as HTMLButtonElement).disabled) notes.push('disabled');
      if (el.getAttribute('aria-disabled') === 'true') notes.push('aria-disabled');
      const box = el.getBoundingClientRect();
      if (box.bottom <= 0 || box.top >= innerHeight || box.right <= 0 || box.left >= innerWidth) {
        notes.push('outside the viewport');
      } else {
        const x = Math.min(Math.max(box.left + box.width / 2, 0), innerWidth - 1);
        const y = Math.min(Math.max(box.top + box.height / 2, 0), innerHeight - 1);
        const top = document.elementFromPoint(x, y);
        if (top && !el.contains(top) && !top.contains(el)) notes.push(`covered by ${tag(top)}`);
      }
      return `"${name(el)}"${notes.length ? ` [${notes.join(', ')}]` : ''}`;
    });
  const seconds = (n: number) => (Number.isFinite(n) ? n.toFixed(3) : String(n));
  const log = (window as { mediaLog?: unknown }).mediaLog as
    { elements: HTMLMediaElement[]; events: string[]; reloads: number } | undefined;
  const media = [...document.querySelectorAll('video, audio')].map((el) => {
    const m = el as HTMLMediaElement;
    const spans: string[] = [];
    for (let i = 0; i < m.buffered.length; i++)
      spans.push(`${seconds(m.buffered.start(i))}-${seconds(m.buffered.end(i))}`);
    // The safety video's load (decision 0119): its attempt, from the player's
    // React key ("<attempt> <link>"); when its link was signed (X-Amz-Date
    // only, never the signature); and the reloads in a row after errors.
    const fiber = Object.keys(m).find((k) => k.startsWith('__reactFiber$'));
    const key = fiber
      ? (m as unknown as Record<string, { key?: unknown } | undefined>)[fiber]?.key
      : null;
    const attempt = typeof key === 'string' ? (key.split(' ')[0] ?? '?') : '?';
    let signed = 'none';
    try {
      signed = new URL(m.currentSrc || m.src).searchParams.get('X-Amz-Date') ?? 'none';
    } catch {
      // No link yet.
    }
    return `${el.tagName.toLowerCase()} at ${seconds(m.currentTime)} of ${seconds(m.duration)}: paused=${String(m.paused)} seeking=${String(m.seeking)} ended=${String(m.ended)} readyState=${String(m.readyState)} networkState=${String(m.networkState)} buffered=[${spans.join(', ')}] error=${m.error ? String(m.error.code) : 'none'} attempt=${attempt} linkSigned=${signed} reloads=${log ? String(log.reloads) : '?'}`;
  });
  const mediaEvents = log
    ? [
        ...log.elements.map((m, i) => {
          const key = Object.keys(m).find((k) => k.startsWith('__reactProps$'));
          const props = key ? (m as unknown as Record<string, Record<string, unknown>>)[key] : null;
          const handlers = props
            ? Object.keys(props).filter((k) => /^on[A-Z]/.test(k) && typeof props[k] === 'function')
            : [];
          return `#${String(i + 1)} ${m.isConnected ? 'in the page' : 'detached'}, React handlers: ${handlers.length ? handlers.join(' ') : 'none'}`;
        }),
        ...(log.events.length > shownEvents
          ? [`… ${String(log.events.length - shownEvents)} earlier events`]
          : []),
        ...log.events.slice(-shownEvents),
      ]
    : [];
  const active = document.activeElement;
  return {
    title: document.title,
    viewport: `${String(innerWidth)}x${String(innerHeight)}, scrolled to ${String(Math.round(scrollY))} of ${String(document.documentElement.scrollHeight)}`,
    headings: list(headings),
    buttons: list(buttons),
    focused: active && active !== document.body ? `${tag(active)} "${name(active)}"` : 'nothing',
    media: list(media),
    mediaEvents,
  };
}

async function describePage(page: Page, index: number, count: number, info: TestInfo) {
  const lines = [`Page ${String(index)} of ${String(count)}: ${redactUrl(page.url())}`];
  const screen = await within(
    page.evaluate(readScreen, { max: MAX_ITEMS, shownEvents: MEDIA_EVENTS_SHOWN }),
  );
  if (typeof screen === 'string') {
    lines.push(`Headings and buttons: ${screen}`);
  } else {
    lines.push(`Title: ${screen.title}`, `Viewport: ${screen.viewport}`);
    lines.push(
      `Headings (${String(screen.headings.length)}):`,
      ...screen.headings.map((h) => `  ${h}`),
    );
    lines.push(
      `Buttons (${String(screen.buttons.length)}):`,
      ...screen.buttons.map((b) => `  ${b}`),
    );
    lines.push(`Focused: ${screen.focused}`);
    if (screen.media.length)
      lines.push(`Media (${String(screen.media.length)}):`, ...screen.media.map((m) => `  ${m}`));
    if (screen.mediaEvents.length)
      lines.push(
        'Media elements and events, in order:',
        ...screen.mediaEvents.map((m) => `  ${m}`),
      );
  }
  const snapshot = await within(page.locator('body').ariaSnapshot({ timeout: STEP_MS }));
  if (snapshot.startsWith('(')) {
    lines.push(`Accessibility snapshot: ${snapshot}`);
  } else {
    const shown = snapshot.slice(0, SNAPSHOT_CHARS);
    lines.push(
      `Accessibility snapshot (${snapshot.length > SNAPSHOT_CHARS ? `first ${String(SNAPSHOT_CHARS)} of ${String(snapshot.length)}` : String(snapshot.length)} characters):`,
      ...shown.split('\n').map((line) => `  ${line}`),
    );
  }
  // Test-results folder names are long slugs, so the screenshot line is added after redacting.
  const described = redact(lines.join('\n'));
  const file = info.outputPath(`page-${String(index)}-on-failure.png`);
  const shot = await within(page.screenshot({ path: file, fullPage: true, timeout: STEP_MS }));
  if (Buffer.isBuffer(shot)) {
    await info.attach(`page ${String(index)} on failure`, { path: file, contentType: 'image/png' });
    return `${described}\nScreenshot: ${relative(process.cwd(), file)}`;
  }
  return `${described}\nScreenshot: ${shot}`;
}

/** Prints and saves what each page showed. Call only for a failed test. */
export async function describeFailedPages(pages: Page[], info: TestInfo) {
  const open = pages.filter((page) => !page.isClosed()).slice(0, MAX_PAGES);
  const header = `──── On screen when "${info.titlePath.slice(1).join(' › ')}" failed (${info.project.name}) ────`;
  if (!open.length) {
    process.stdout.write(`${header}\nNo page was open.\n`);
    return;
  }
  const parts: string[] = [];
  for (const [i, page] of open.entries())
    parts.push(await describePage(page, i + 1, open.length, info));
  const text = `${header}\n${parts.join('\n\n')}\n${'─'.repeat(40)}\n`;
  const file = info.outputPath('pages-on-failure.txt');
  await writeFile(file, text);
  await info.attach('pages on failure', { path: file, contentType: 'text/plain' });
  // One write, so another worker's output cannot land in the middle of it.
  process.stdout.write(text);
}
