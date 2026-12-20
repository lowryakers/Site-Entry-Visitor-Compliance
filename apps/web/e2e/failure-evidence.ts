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

interface Screen {
  title: string;
  viewport: string;
  headings: string[];
  buttons: string[];
  focused: string;
  media: string[];
}

/** Runs in the page. */
function readScreen(max: number): Screen {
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
  const media = [...document.querySelectorAll('video, audio')].map((el) => {
    const m = el as HTMLMediaElement;
    const spans: string[] = [];
    for (let i = 0; i < m.buffered.length; i++)
      spans.push(`${seconds(m.buffered.start(i))}-${seconds(m.buffered.end(i))}`);
    return `${el.tagName.toLowerCase()} at ${seconds(m.currentTime)} of ${seconds(m.duration)}: paused=${String(m.paused)} seeking=${String(m.seeking)} ended=${String(m.ended)} readyState=${String(m.readyState)} networkState=${String(m.networkState)} buffered=[${spans.join(', ')}] error=${m.error ? String(m.error.code) : 'none'}`;
  });
  const active = document.activeElement;
  return {
    title: document.title,
    viewport: `${String(innerWidth)}x${String(innerHeight)}, scrolled to ${String(Math.round(scrollY))} of ${String(document.documentElement.scrollHeight)}`,
    headings: list(headings),
    buttons: list(buttons),
    focused: active && active !== document.body ? `${tag(active)} "${name(active)}"` : 'nothing',
    media: list(media),
  };
}

async function describePage(page: Page, index: number, count: number, info: TestInfo) {
  const lines = [`Page ${String(index)} of ${String(count)}: ${redactUrl(page.url())}`];
  const screen = await within(page.evaluate(readScreen, MAX_ITEMS));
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
