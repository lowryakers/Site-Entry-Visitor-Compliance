// import() that can be tried again after a failed fetch (weak signal).
//
// A browser remembers a failed import() of an address and fails every later
// import() of it at once, without fetching again (CI showed this in Chromium
// and WebKit). So the file is first fetched with fetch(), whose failures are
// not remembered, and import() runs only once it has arrived: it is then read
// from the browser's cache (the files are cached for a year, by name). A
// failed fetch never reaches import(), so the next try fetches again.
//
// A fetch that stalls (weak signal: no answer, no failure) is given up by its
// caller through `signal` (the Spanish words, i18n.tsx): the request is
// aborted, so the next try sends a new one rather than waiting behind it (a
// browser may hold a second request for an address until the first ends).
// The stall it answers is the network's: import() runs only once the whole
// file is in hand.
//
// `address` is '__chunk:Name__', which the build replaces with the built
// file's address (vite.config.ts, chunkAddresses). The dev server serves
// modules itself, so in development it is a plain import().
export function retryableImport<T>(
  load: () => Promise<T>,
  address: string,
): (signal?: AbortSignal) => Promise<T> {
  return async (signal) => {
    if (!import.meta.env.DEV) {
      const response = await fetch(address, signal ? { signal } : undefined);
      if (!response.ok) throw new Error(`${address}: ${String(response.status)}`);
      // All of it, so import() finds the whole file in the cache.
      await response.arrayBuffer();
      signal?.throwIfAborted();
    }
    return load();
  };
}
