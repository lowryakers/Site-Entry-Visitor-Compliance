// The visitor's sign-in form, asked for while the app itself downloads
// (decision 0070). On a slow phone connection each request costs a round trip
// of half a second or more; started here, the form's own request overlaps the
// app's download instead of waiting for it. The app takes this answer once
// (api.ts, entryConfig), and asks again itself for a retry. Nothing else here:
// this file is on the visitor's first download.
(function () {
  var match = /^\/e\/([^/]+)\/?$/.exec(location.pathname);
  if (!match || typeof fetch !== 'function') return;
  window.__entryConfig = { token: match[1], response: fetch('/api/entry/' + match[1]) };
})();
