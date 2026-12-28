// The check-in page opens with no signal on a kiosk tablet (decision 0090), and
// on a visitor's own phone after its first scan (decision 0094): a tablet that
// reloads at a gate, or a phone that scans the poster again, with no signal
// still signs people in and out. Registered by the page's on-demand offline
// part only, never in the first download, for /e/ only (never the staff app).
// The same pattern as the staff app's /app-sw.js (decision 0071).
//
// It keeps the page's own files and nothing else: never an /api answer, so
// nothing a visitor typed is ever in it. The page is always fetched first and
// the saved copy used only when that fails, answers with a server error, or
// takes over 5 seconds (decision 0124), so a deploy reaches every tablet that
// has signal. Only the app's own page is ever saved as the page.
'use strict';

const SHELL = 'entrisa-entry-shell';
const FILES = 'entrisa-entry-files';
// Every /e/ address is the same page (routes/web.ts).
const SHELL_URL = '/e/';

const isAppPage = (url) => url.pathname.startsWith('/e/');
// Built files carry a content hash in their name and never change; the brand's
// fonts and logos are dropped with the old files at the next deploy.
// The early request for the form (decision 0072) is a file of the page too.
const isAppFile = (url) =>
  url.origin === self.location.origin &&
  (url.pathname.startsWith('/assets/') ||
    url.pathname.startsWith('/brand/') ||
    /^\/entry-early-v\d+\.js$/.test(url.pathname));

// The files a page names: what it needs before any code runs.
const filesIn = (html) =>
  [...html.matchAll(/(?:src|href)="(\/(?:assets\/|brand\/|entry-early-v\d+\.js)[^"]*)"/g)].map(
    (m) => m[1],
  );

// How long a page request may take before the kept page is opened instead
// (decision 0124): on weak Wi-Fi a request may hang rather than fail.
const NETWORK_MS = 5000;

// The app's own page names its built entry file. A page that does not (a
// Wi-Fi login page answering 200 for every address) is never kept: kept, it
// would replace the page and drop every kept file (decision 0124).
const namesTheApp = (html) => /<script\b[^>]*\bsrc="\/assets\/[^"]+\.js"/.test(html);

/** Keeps the app's page, its files, and drops files an older page needed. */
async function keepShell(response) {
  const html = await response.clone().text();
  if (!namesTheApp(html)) return;
  const shell = await caches.open(SHELL);
  const before = await shell.match(SHELL_URL);
  await shell.put(SHELL_URL, response);
  const files = await caches.open(FILES);
  await Promise.all(filesIn(html).map((f) => files.match(f).then((hit) => hit || files.add(f))));
  // A new deploy: the old files go (the new page fetches what it lazy-loads).
  if (before && (await before.text()) !== html) {
    const keep = new Set(filesIn(html).map((f) => new URL(f, self.location.origin).href));
    for (const request of await files.keys())
      if (!keep.has(request.url)) await files.delete(request);
  }
}

self.addEventListener('install', (event) => {
  event.waitUntil(
    fetch(SHELL_URL, { cache: 'no-store' })
      .then((response) => (response.ok ? keepShell(response) : undefined))
      .then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

// The page names the files it has loaded so far (its lazy parts included),
// which were fetched before this worker was there to see them.
self.addEventListener('message', (event) => {
  const list = event.data && Array.isArray(event.data.keep) ? event.data.keep : [];
  const urls = list.map((u) => new URL(u, self.location.origin)).filter(isAppFile);
  event.waitUntil(
    caches
      .open(FILES)
      .then((files) =>
        Promise.all(
          urls.map((u) =>
            files.match(u.href).then((hit) => hit || files.add(u.href).catch(() => undefined)),
          ),
        ),
      ),
  );
});

/**
 * The page from the network when it answers in time and the server works;
 * else the kept page (decision 0124): on an error, a 5xx, or no answer in
 * NETWORK_MS. With no kept page, whatever the network gives.
 */
async function openPage(event, request) {
  const kept = () => caches.match(SHELL_URL, { cacheName: SHELL });
  const network = fetch(request).then((response) => {
    if (response.ok) event.waitUntil(keepShell(response.clone()));
    return response;
  });
  // Answered after the kept page was opened: nothing waits for it.
  network.catch(() => undefined);
  let timer;
  const slow = new Promise((resolve) => {
    timer = setTimeout(resolve, NETWORK_MS, null);
  });
  try {
    const response = await Promise.race([network, slow]);
    if (response && response.status < 500) return response;
    return (await kept()) || (response ?? (await network));
  } catch {
    return (await kept()) || Response.error();
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate' && isAppPage(url)) {
    event.respondWith(openPage(event, request));
    return;
  }

  if (isAppFile(url)) {
    event.respondWith(
      // A module script is fetched with an Origin header and the server may
      // answer "Vary: Origin": the file is the same either way.
      caches.match(request, { cacheName: FILES, ignoreVary: true }).then(
        (saved) =>
          saved ||
          fetch(request).then((response) => {
            if (response.ok) {
              const copy = response.clone();
              event.waitUntil(caches.open(FILES).then((files) => files.put(request, copy)));
            }
            return response;
          }),
      ),
    );
  }
});
