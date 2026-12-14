// Runs before every test file (vitest.config.ts setupFiles). No test may send
// anything to a model provider: a request to one fails at once, whatever code
// made it, now or added later (decision 0078). The adapter's own test hands
// the SDK a fetch of its own and never reaches this one.
export const MODEL_HOSTS = ['api.anthropic.com'];

const realFetch = globalThis.fetch;
globalThis.fetch = (input: string | URL | Request, init?: RequestInit) => {
  const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
  const host = new URL(href, 'http://localhost').hostname;
  if (MODEL_HOSTS.includes(host))
    return Promise.reject(new Error(`A test tried to reach ${host}: use the fake reader`));
  return realFetch(input, init);
};
// The SDK would read a key from here; no test has one.
delete process.env.ANTHROPIC_API_KEY;
