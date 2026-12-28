// What the logger may write (decision 0123). Every bearer link the app hands
// out (an auditor's, a visitor's pass, a booking's, a document's, an invite, a
// video ticket, a certificate link, a sign-in link) carries its secret in the
// path. The request log redacts each of them, found from the route
// definitions themselves: a path parameter whose name says it is a token or a
// secret is masked in every request that matches the route, so a route added
// later is covered without anyone listing it. The web app's own pages are
// matched the same way from PAGE_ROUTES, which a test reads against the web
// app's router. A query value whose name says the same is masked too.
//
// Errors: a database error's detail text (`Key (email)=(…) already exists`),
// its message (which can quote a value) and its query parameters never reach a
// log; its code, constraint, table and column do.
/** A path parameter or query name that carries a bearer secret. */
export const isSecretName = (name: string): boolean => /token|secret/i.test(name);

/**
 * The web app's pages that carry a token (apps/web/src/App.tsx and the routers
 * it renders). test/invariants/no-tokens-in-logs.test.ts reads the router and
 * fails when a page with a token parameter is missing here.
 */
export const PAGE_ROUTES = [
  '/auth/:token',
  '/e/:entryToken',
  '/e/:entryToken/pass/:passToken',
  '/auditor/:token',
  '/book/:pageToken',
  '/bookings/manage/:token',
  '/bookings/details/:token',
  '/w/:token',
  '/c/:token',
  '/i/:token',
] as const;

export const REDACTED = '[redacted]';

type Segment = { literal: string } | { param: string; secret: boolean };

const segmentsOf = (url: string): Segment[] =>
  url
    .split('/')
    .slice(1)
    .map((part) => {
      if (!part.startsWith(':')) return { literal: part };
      const param = part.slice(1).replace(/\?$/, '');
      return { param, secret: isSecretName(param) };
    });

/** The routes whose paths carry a secret, kept as segments to match against. */
export class SecretPaths {
  private readonly patterns: Segment[][] = [];

  constructor(urls: readonly string[] = PAGE_ROUTES) {
    for (const url of urls) this.add(url);
  }

  /** Called for every registered route; only a path with a secret parameter is kept. */
  add(url: string): void {
    // A wildcard route's tail is a file path, never a token.
    if (url.includes('*')) return;
    const segments = segmentsOf(url);
    if (segments.some((s) => 'secret' in s && s.secret)) this.patterns.push(segments);
  }

  /** The URL as it may be logged: every secret path part and query value masked. */
  redact(url: string): string {
    const queryAt = url.search(/[?#]/);
    const path = queryAt === -1 ? url : url.slice(0, queryAt);
    const rest = queryAt === -1 ? '' : url.slice(queryAt);
    const parts = path.split('/');
    const masked = new Set<number>();
    for (const pattern of this.patterns) {
      if (parts.length - 1 < pattern.length && !isOptionalTail(pattern, parts.length - 1)) continue;
      const matches = pattern.every((segment, i) => {
        const part = parts[i + 1];
        if (part === undefined) return 'param' in segment;
        return 'literal' in segment ? segment.literal === part : part !== '';
      });
      if (!matches) continue;
      pattern.forEach((segment, i) => {
        if ('secret' in segment && segment.secret && parts[i + 1] !== undefined) masked.add(i + 1);
      });
    }
    const safePath = parts.map((p, i) => (masked.has(i) ? REDACTED : p)).join('/');
    return safePath + redactQuery(rest);
  }
}

// `/c/:token?` also matches `/c`: a missing last part is no secret to mask.
const isOptionalTail = (pattern: Segment[], have: number) =>
  pattern.slice(have).every((s) => 'param' in s);

function redactQuery(rest: string): string {
  if (!rest.startsWith('?')) return rest;
  const hashAt = rest.indexOf('#');
  const query = hashAt === -1 ? rest.slice(1) : rest.slice(1, hashAt);
  const hash = hashAt === -1 ? '' : rest.slice(hashAt);
  const safe = query
    .split('&')
    .map((pair) => {
      const eq = pair.indexOf('=');
      if (eq === -1) return pair;
      let name = pair.slice(0, eq);
      try {
        name = decodeURIComponent(name);
      } catch {
        // A malformed name is checked as written.
      }
      return isSecretName(name) ? `${pair.slice(0, eq)}=${REDACTED}` : pair;
    })
    .join('&');
  return `?${safe}${hash}`;
}

/** A Postgres error, as node-postgres raises it: a SQLSTATE code and a severity. */
interface DatabaseErrorLike extends Error {
  code: string;
  severity?: string;
  constraint?: string;
  table?: string;
  column?: string;
  schema?: string;
  dataType?: string;
  routine?: string;
}

const isDatabaseError = (err: Error): err is DatabaseErrorLike => {
  const fields = err as unknown as { code?: unknown; severity?: unknown };
  return (
    typeof fields.code === 'string' &&
    /^[0-9A-Z]{5}$/.test(fields.code) &&
    typeof fields.severity === 'string'
  );
};

/** An error as the log writes it: the shape the logger's `err` serializer returns. */
export interface SerializedError {
  [key: string]: unknown;
  type: string;
  message: string;
  stack: string;
}

/** The stack's frames only: its first line repeats the message. */
const framesOf = (stack: string | undefined): string =>
  (stack ?? '')
    .split('\n')
    .filter((line) => /^\s+at /.test(line))
    .join('\n');

/**
 * The logger's `err` serializer. Any other error is written as pino's own
 * serializer writes it (type, message, stack, its own fields, its cause); a
 * database error keeps only what names the failure, never a value from a row.
 */
export function serializeError(err: unknown, seen = new Set<unknown>()): unknown {
  if (!(err instanceof Error)) return err;
  if (seen.has(err)) return '[Circular]';
  seen.add(err);
  const type = err.constructor.name;
  if (isDatabaseError(err)) {
    const out: Record<string, unknown> = {
      type,
      message: `database error ${err.code}`,
      stack: `${type}: database error ${err.code}\n${framesOf(err.stack)}`,
      code: err.code,
    };
    for (const key of [
      'severity',
      'constraint',
      'table',
      'column',
      'schema',
      'dataType',
      'routine',
    ] as const) {
      if (err[key] !== undefined) out[key] = err[key];
    }
    return out;
  }
  const out: Record<string, unknown> = { type, message: err.message, stack: err.stack ?? '' };
  for (const [key, value] of Object.entries(err)) {
    if (key === 'cause') continue;
    out[key] = value instanceof Error ? serializeError(value, seen) : value;
  }
  if (err.cause !== undefined) out.cause = serializeError(err.cause, seen);
  // An AggregateError's errors, each through the same rules.
  if (err instanceof AggregateError)
    out.aggregateErrors = err.errors.map((e: unknown) => serializeError(e, seen));
  return out;
}

/** The request as the log writes it: no headers, the URL with its secrets masked. */
export const requestSerializer =
  (paths: SecretPaths, redactExtra: (url: string) => string = (u) => u) =>
  (req: { method: string; url: string; host: string; ip: string }) => ({
    method: req.method,
    url: paths.redact(redactExtra(req.url)),
    host: req.host,
    remoteAddress: req.ip,
  });
