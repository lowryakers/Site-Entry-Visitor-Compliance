// import() that can be tried again after a failed fetch (weak signal).
//
// A browser remembers a failed import() of an address and fails every later
// import() of it at once, without fetching again (CI showed this in Chromium
// and WebKit). So the file is first fetched with fetch(), whose failures are
// not remembered, and import() runs only once it has arrived: it is then read
// from the browser's cache (the files are cached for a year, by name). A
// failed fetch never reaches import(), so the next try fetches again.
//
// `address` is '__chunk:Name__', which the build replaces with the built
// file's address (vite.config.ts, chunkAddresses). The dev server serves
// modules itself, so in development it is a plain import().
export function retryableImport<T>(load: () => Promise<T>, address: string): () => Promise<T> {
  return async () => {
    if (!import.meta.env.DEV) {
      const response = await fetch(address);
      if (!response.ok) throw new Error(`${address}: ${String(response.status)}`);
      // All of it, so import() finds the whole file in the cache.
      await response.arrayBuffer();
    }
    return load();
  };
}
