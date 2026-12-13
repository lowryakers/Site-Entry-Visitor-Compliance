// Security headers on every response (the Dec 11 audit). A route that sets one
// of these itself keeps its own: the document route's sandbox CSP stays as it
// is. The CSP goes on HTML only; the web app's preview server (browser tests)
// sends the same headers from here, so the tests run under this exact policy.
import type { FastifyInstance } from 'fastify';

/**
 * For every HTML page, the app's and the public site's. Scripts only from this
 * origin: never 'unsafe-inline' or 'unsafe-eval' for scripts. Inline styles are
 * allowed (the public site's <style> block and style="" attributes). The
 * site's JSON-LD block is data, not script, so it needs nothing here.
 */
export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');

/** On every response, whatever its type. */
export const BASE_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
  // The camera is the visitor's own, for a photo of their certificate.
  'permissions-policy': 'camera=(self), microphone=(), geolocation=()',
};

/** About 180 days. Only over https, and without includeSubDomains. */
export const STRICT_TRANSPORT_SECURITY = 'max-age=15552000';

/** Every header the server adds, for a page served elsewhere (the preview server). */
export function pageSecurityHeaders(https: boolean): Record<string, string> {
  return {
    ...BASE_SECURITY_HEADERS,
    'content-security-policy': CONTENT_SECURITY_POLICY,
    ...(https ? { 'strict-transport-security': STRICT_TRANSPORT_SECURITY } : {}),
  };
}

export function securityHeaders(app: FastifyInstance, publicUrl: string): void {
  const https = new URL(publicUrl).protocol === 'https:';
  app.addHook('onSend', async (request, reply, payload) => {
    const set = (name: string, value: string) => {
      if (!reply.hasHeader(name)) void reply.header(name, value);
    };
    for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) set(name, value);
    if (https) set('strict-transport-security', STRICT_TRANSPORT_SECURITY);
    const type = reply.getHeader('content-type');
    // A route reviewed in routes.test.ts may go without one (the video diagnostic page).
    // (Typed here, not from access.ts: the web app's preview server imports this file alone.)
    const config = request.routeOptions.config as { noContentSecurityPolicy?: true } | undefined;
    const noCsp = config?.noContentSecurityPolicy === true;
    if (typeof type === 'string' && type.startsWith('text/html') && !noCsp)
      set('content-security-policy', CONTENT_SECURITY_POLICY);
    return payload;
  });
}
