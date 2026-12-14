// The staff app opens with no signal (decision 0069): a warden whose phone
// dropped the page, or who reloads it in the parking lot, still gets the roll
// call. Registered by the staff app only, for /app; a visitor's phone never
// installs it.
//
// It keeps the app's own files and nothing else: never an /api answer, so the
// only personal data on the phone is what the app itself keeps (and clears at
// sign-out). The app's page is always fetched first and the saved copy used
// only when that fails, so a deploy reaches every phone that has signal.
'use strict';

const SHELL = 'entrisa-app-shell';
const FILES = 'entrisa-app-files';
const SHELL_URL = '/app';

const isAppPage = (url) => url.pathname === '/app' || url.pathname.startsWith('/app/');
// Built files carry a content hash in their name and never change; the brand's
// fonts and logos are dropped with the old files at the next deploy.
const isAppFile = (url) =>
  url.origin === self.location.origin &&
  (url.pathname.startsWith('/assets/') || url.pathname.startsWith('/brand/'));

// The files a page names: what it needs before any code runs.
const filesIn = (html) =>
  [...html.matchAll(/(?:src|href)="(\/(?:assets|brand)\/[^"]+)"/g)].map((m) => m[1]);

/** Keeps the app's page, its files, and drops files an older page needed. */
async function keepShell(response) {
  const html = await response.clone().text();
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

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (request.mode === 'navigate' && isAppPage(url)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          if (response.ok) event.waitUntil(keepShell(response.clone()));
          return response;
        })
        .catch(() =>
          caches.match(SHELL_URL, { cacheName: SHELL }).then((saved) => saved || Response.error()),
        ),
    );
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
