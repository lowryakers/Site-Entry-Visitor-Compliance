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
/**
 * The policy, with the file bucket's origins added to connect-src when the
 * browser sends files there (decision 0058), and as media-src for the safety
 * video it plays from there (decision 0089). Nothing else changes.
 */
export function contentSecurityPolicy(connectOrigins: readonly string[] = []): string {
  return [
    ...CSP_DIRECTIVES.map((d) =>
      d === "connect-src 'self'" && connectOrigins.length
        ? `connect-src 'self' ${connectOrigins.join(' ')}`
        : d,
    ),
    // The site's safety video plays from the bucket's signed GET (decision
    // 0089): the same origins, for media only. Without a bucket, default-src
    // 'self' already covers it.
    ...(connectOrigins.length ? [`media-src 'self' ${connectOrigins.join(' ')}`] : []),
  ].join('; ');
}

const CSP_DIRECTIVES = [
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
];

/** The policy with nothing added: no file bucket. */
export const CONTENT_SECURITY_POLICY = contentSecurityPolicy();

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
export function pageSecurityHeaders(
  https: boolean,
  connectOrigins: readonly string[] = [],
): Record<string, string> {
  return {
    ...BASE_SECURITY_HEADERS,
    'content-security-policy': contentSecurityPolicy(connectOrigins),
    ...(https ? { 'strict-transport-security': STRICT_TRANSPORT_SECURITY } : {}),
  };
}

export function securityHeaders(
  app: FastifyInstance,
  publicUrl: string,
  /** The file bucket's origins, when the browser sends files there (decision 0058). */
  connectOrigins: readonly string[] = [],
): void {
  const https = new URL(publicUrl).protocol === 'https:';
  const policy = contentSecurityPolicy(connectOrigins);
  app.addHook('onSend', async (_request, reply, payload) => {
    const set = (name: string, value: string) => {
      if (!reply.hasHeader(name)) void reply.header(name, value);
    };
    for (const [name, value] of Object.entries(BASE_SECURITY_HEADERS)) set(name, value);
    if (https) set('strict-transport-security', STRICT_TRANSPORT_SECURITY);
    const type = reply.getHeader('content-type');
    if (typeof type === 'string' && type.startsWith('text/html'))
      set('content-security-policy', policy);
    return payload;
  });
}
