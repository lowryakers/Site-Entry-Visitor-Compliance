// An S3-compatible server inside the test process (decision 0058). Not the real
// bucket and not MinIO: small enough to read, and it can be made to fail on
// demand (hang, answer 500, refuse connections), which the failure-injection
// tests need, and can send one file's PUT slowly or never answer it, chosen by
// its size so tests running side by side are not slowed (decision 0125). It
// checks presigned URLs the way a real provider does: the
// signature over the method, path, query and every signed header (so a PUT
// with another Content-Type or Content-Length than the one signed is refused),
// and the expiry. Requests signed in the Authorization header (the SDK's own
// calls) must carry the right access key.
import { createHash, createHmac } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { AddressInfo, Socket } from 'node:net';
import { SignatureV4 } from '@smithy/signature-v4';

export type Fault = 'none' | 'hang' | 'error500' | 'refuse';

interface StoredObject {
  body: Buffer;
  contentType: string;
  lastModified: Date;
}

class Sha256 {
  private readonly hash;
  constructor(secret?: string | Uint8Array) {
    this.hash = secret ? createHmac('sha256', secret) : createHash('sha256');
  }
  update(data: string | Uint8Array): void {
    this.hash.update(data);
  }
  digest(): Promise<Uint8Array> {
    return Promise.resolve(new Uint8Array(this.hash.digest()));
  }
  reset(): void {
    /* not needed */
  }
}

export interface S3Mock {
  endpoint: string;
  bucket: string;
  region: string;
  accessKeyId: string;
  secretAccessKey: string;
  objects: Map<string, StoredObject>;
  /** Every request the server saw: method, key, and how it ended. */
  requests: { method: string; key: string; status: number }[];
  cors: string | null;
  setFault(fault: Fault): Promise<void>;
  /** The next `n` copy requests answer 500 (a copy that fails, decision 0058). */
  failCopies(n: number): void;
  /**
   * A PUT of exactly `size` bytes is read at `bytesPerSecond` from then on:
   * a slow line, made here in the server, so it works in every browser.
   */
  throttlePuts(size: number, bytesPerSecond: number): void;
  /** A PUT of exactly `size` bytes is never read nor answered: a line that hangs. */
  holdPuts(size: number): void;
  /**
   * The next PUT of exactly `size` bytes is read for `after` bytes, then
   * never again and never answered: a line that dies mid-upload. Later ones
   * of that size are taken as usual.
   */
  killNextPut(size: number, after: number): void;
  /** Puts an object directly (test set-up). */
  putObject(key: string, body: Buffer, contentType: string, lastModified?: Date): void;
  close(): Promise<void>;
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export async function startS3Mock(
  o: {
    bucket?: string;
    accessKeyId?: string;
    secretAccessKey?: string;
    region?: string;
    /** A fixed port (the browser tests); 0 by default: any free one. */
    port?: number;
  } = {},
): Promise<S3Mock> {
  const bucket = o.bucket ?? 'entrisa-test';
  const accessKeyId = o.accessKeyId ?? 'TESTACCESSKEY';
  const secretAccessKey = o.secretAccessKey ?? 'test-secret-key-not-real';
  const region = o.region ?? 'us-west-2';
  const objects = new Map<string, StoredObject>();
  const requests: S3Mock['requests'] = [];
  let fault: Fault = 'none';
  let copyFailures = 0;
  const hanging = new Set<ServerResponse>();
  const slowPuts = new Map<number, number>();
  const heldPuts = new Set<number>();
  const dyingPuts = new Map<number, number>();
  const sockets = new Set<Socket>();
  const signer = new SignatureV4({
    service: 's3',
    region,
    credentials: { accessKeyId, secretAccessKey },
    sha256: Sha256 as unknown as ConstructorParameters<typeof SignatureV4>[0]['sha256'],
    uriEscapePath: false,
    applyChecksum: false,
  });
  const state = { cors: null as string | null };

  /** The body; at `bytesPerSecond` when given, read a tenth of a second's worth at a time. */
  const readBody = (req: IncomingMessage, bytesPerSecond?: number) =>
    new Promise<Buffer>((resolve, reject) => {
      const chunks: Buffer[] = [];
      req.on('end', () => {
        resolve(Buffer.concat(chunks));
      });
      req.on('error', reject);
      if (!bytesPerSecond) {
        req.on('data', (c: Buffer) => chunks.push(c));
        return;
      }
      req.pause();
      const tick = setInterval(() => {
        let budget = Math.ceil(bytesPerSecond / 10);
        let chunk: Buffer | null;
        while (budget > 0 && (chunk = req.read(Math.min(budget, 16_384)) as Buffer | null)) {
          chunks.push(chunk);
          budget -= chunk.length;
        }
        // read(n) holds back a last piece shorter than n until the body ends.
        if (budget > 0 && req.readableLength > 0 && req.readableLength < budget) {
          const rest = req.read() as Buffer | null;
          if (rest) chunks.push(rest);
        }
      }, 100);
      req.on('close', () => {
        clearInterval(tick);
      });
    });

  const fail = (res: ServerResponse, status: number, code: string) => {
    res.writeHead(status, { 'content-type': 'application/xml' });
    res.end(`<?xml version="1.0"?><Error><Code>${code}</Code></Error>`);
  };

  /** A presigned request's signature, worked out again from what arrived. */
  async function presignedOk(req: IncomingMessage, url: URL): Promise<string | null> {
    const q = url.searchParams;
    const credential = q.get('X-Amz-Credential') ?? '';
    if (!credential.startsWith(`${accessKeyId}/`)) return 'InvalidAccessKeyId';
    const amzDate = q.get('X-Amz-Date') ?? '';
    const expires = Number(q.get('X-Amz-Expires') ?? '0');
    const signedAt = new Date(
      `${amzDate.slice(0, 4)}-${amzDate.slice(4, 6)}-${amzDate.slice(6, 8)}T${amzDate.slice(9, 11)}:${amzDate.slice(11, 13)}:${amzDate.slice(13, 15)}Z`,
    );
    if (Number.isNaN(signedAt.getTime()) || Date.now() > signedAt.getTime() + expires * 1000)
      return 'AccessDenied';
    const signedHeaders = (q.get('X-Amz-SignedHeaders') ?? '').split(';').filter(Boolean);
    const headers: Record<string, string> = {};
    for (const h of signedHeaders) {
      const v = req.headers[h];
      if (v === undefined) return 'SignatureDoesNotMatch';
      headers[h] = Array.isArray(v) ? v.join(',') : v;
    }
    // A presigned URL's payload is the one it names (UNSIGNED-PAYLOAD from the SDK).
    headers['X-Amz-Content-Sha256'] = q.get('X-Amz-Content-Sha256') ?? 'UNSIGNED-PAYLOAD';
    const query: Record<string, string> = {};
    for (const [k, v] of q) if (k !== 'X-Amz-Signature') query[k] = v;
    const presigned = await signer.presign(
      {
        method: req.method ?? 'GET',
        protocol: 'http:',
        hostname: url.hostname,
        port: Number(url.port),
        path: url.pathname,
        query,
        headers,
      },
      {
        signingDate: signedAt,
        expiresIn: expires,
        signableHeaders: new Set(signedHeaders),
      },
    );
    return presigned.query?.['X-Amz-Signature'] === q.get('X-Amz-Signature')
      ? null
      : 'SignatureDoesNotMatch';
  }

  const server: Server = createServer((req, res) => {
    void (async () => {
      const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
      if (url.pathname === '/__health') {
        res.writeHead(200);
        res.end('ok');
        return;
      }
      // The browser tests' controls (scripts/e2e-s3.ts): one size's PUTs slow, or held.
      if (req.method === 'POST' && ['/__throttle', '/__hold', '/__kill'].includes(url.pathname)) {
        const size = Number(url.searchParams.get('size'));
        if (url.pathname === '/__hold') heldPuts.add(size);
        else if (url.pathname === '/__kill')
          dyingPuts.set(size, Number(url.searchParams.get('after')));
        else slowPuts.set(size, Number(url.searchParams.get('rate')));
        res.writeHead(204);
        res.end();
        return;
      }
      // Path style: /<bucket>/<key>. Virtual-hosted: <bucket>.host/<key>.
      const path = decodeURIComponent(url.pathname);
      let key: string;
      if ((req.headers.host ?? '').startsWith(`${bucket}.`)) key = path.slice(1);
      else if (path === `/${bucket}` || path.startsWith(`/${bucket}/`))
        key = path.slice(bucket.length + 2);
      else {
        fail(res, 404, 'NoSuchBucket');
        return;
      }
      const record = (status: number) => requests.push({ method: req.method ?? '', key, status });
      // Browsers ask before a cross-origin PUT.
      if (req.method === 'OPTIONS') {
        res.writeHead(200, {
          'access-control-allow-origin': req.headers.origin ?? '*',
          'access-control-allow-methods': 'PUT, GET, HEAD',
          'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*',
          'access-control-max-age': '3000',
        });
        res.end();
        return;
      }
      const cors = {
        'access-control-allow-origin': req.headers.origin ?? '*',
        'access-control-expose-headers': 'ETag',
      };
      const length = Number(req.headers['content-length'] ?? -1);
      if (fault === 'hang' || (req.method === 'PUT' && heldPuts.has(length))) {
        hanging.add(res);
        return;
      }
      const dieAfter = req.method === 'PUT' ? dyingPuts.get(length) : undefined;
      if (dieAfter !== undefined) {
        dyingPuts.delete(length);
        hanging.add(res);
        let read = 0;
        const take = (c: Buffer) => {
          read += c.length;
          if (read < dieAfter) return;
          req.off('data', take);
          req.pause();
          record(0);
        };
        req.on('data', take);
        return;
      }
      if (fault === 'error500') {
        record(500);
        await readBody(req);
        fail(res, 500, 'InternalError');
        return;
      }
      if (url.searchParams.has('X-Amz-Signature')) {
        const problem = await presignedOk(req, url);
        if (problem) {
          await readBody(req);
          record(403);
          res.writeHead(403, { 'content-type': 'application/xml', ...cors });
          res.end(`<?xml version="1.0"?><Error><Code>${problem}</Code></Error>`);
          return;
        }
      } else if (!(req.headers.authorization ?? '').includes(`Credential=${accessKeyId}/`)) {
        await readBody(req);
        record(403);
        fail(res, 403, 'AccessDenied');
        return;
      }
      const body = await readBody(req, req.method === 'PUT' ? slowPuts.get(length) : undefined);
      if (req.method === 'PUT' && url.searchParams.has('cors')) {
        state.cors = body.toString('utf8');
        record(200);
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method === 'GET' && url.searchParams.has('cors')) {
        record(state.cors ? 200 : 404);
        if (!state.cors) {
          fail(res, 404, 'NoSuchCORSConfiguration');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end(state.cors);
        return;
      }
      if (req.method === 'HEAD' && key === '') {
        record(200);
        res.writeHead(200);
        res.end();
        return;
      }
      if (req.method === 'GET' && key === '' && url.searchParams.get('list-type') === '2') {
        const prefix = url.searchParams.get('prefix') ?? '';
        const max = Number(url.searchParams.get('max-keys') ?? '1000');
        const after = url.searchParams.get('continuation-token') ?? '';
        const keys = [...objects.keys()].filter((k) => k.startsWith(prefix) && k > after).sort();
        const page = keys.slice(0, max);
        const truncated = keys.length > max;
        record(200);
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end(
          `<?xml version="1.0"?><ListBucketResult><Name>${bucket}</Name><Prefix>${xml(prefix)}</Prefix><KeyCount>${String(page.length)}</KeyCount><MaxKeys>${String(max)}</MaxKeys><IsTruncated>${String(truncated)}</IsTruncated>${
            truncated
              ? `<NextContinuationToken>${xml(page.at(-1) ?? '')}</NextContinuationToken>`
              : ''
          }${page
            .map((k) => {
              const obj = objects.get(k);
              return `<Contents><Key>${xml(k)}</Key><LastModified>${(obj?.lastModified ?? new Date()).toISOString()}</LastModified><Size>${String(obj?.body.length ?? 0)}</Size></Contents>`;
            })
            .join('')}</ListBucketResult>`,
        );
        return;
      }
      // CopyObject: a PUT naming its source in x-amz-copy-source ("bucket/key").
      const copySource = req.headers['x-amz-copy-source'];
      if (req.method === 'PUT' && typeof copySource === 'string') {
        if (copyFailures > 0) {
          copyFailures--;
          record(500);
          fail(res, 500, 'InternalError');
          return;
        }
        const source = decodeURIComponent(copySource.replace(/^\//, ''));
        const sourceKey = source.startsWith(`${bucket}/`) ? source.slice(bucket.length + 1) : '';
        const from = objects.get(sourceKey);
        if (!from) {
          record(404);
          fail(res, 404, 'NoSuchKey');
          return;
        }
        const copied = { ...from, body: Buffer.from(from.body), lastModified: new Date() };
        objects.set(key, copied);
        record(200);
        res.writeHead(200, { 'content-type': 'application/xml' });
        res.end(
          `<?xml version="1.0"?><CopyObjectResult><ETag>"${createHash('md5').update(copied.body).digest('hex')}"</ETag><LastModified>${copied.lastModified.toISOString()}</LastModified></CopyObjectResult>`,
        );
        return;
      }
      if (req.method === 'PUT') {
        const declared = Number(req.headers['content-length'] ?? body.length);
        if (declared !== body.length) {
          record(400);
          fail(res, 400, 'IncompleteBody');
          return;
        }
        objects.set(key, {
          body,
          contentType: req.headers['content-type'] ?? 'application/octet-stream',
          lastModified: new Date(),
        });
        record(200);
        res.writeHead(200, { etag: `"${createHash('md5').update(body).digest('hex')}"`, ...cors });
        res.end();
        return;
      }
      const obj = objects.get(key);
      if (req.method === 'DELETE') {
        objects.delete(key);
        record(204);
        res.writeHead(204);
        res.end();
        return;
      }
      if (!obj) {
        record(404);
        if (req.method === 'HEAD') {
          res.writeHead(404);
          res.end();
          return;
        }
        fail(res, 404, 'NoSuchKey');
        return;
      }
      const headers: Record<string, string> = {
        'content-type': url.searchParams.get('response-content-type') ?? obj.contentType,
        'last-modified': obj.lastModified.toUTCString(),
        etag: `"${createHash('md5').update(obj.body).digest('hex')}"`,
        ...cors,
      };
      const disposition = url.searchParams.get('response-content-disposition');
      if (disposition) headers['content-disposition'] = disposition;
      const cache = url.searchParams.get('response-cache-control');
      if (cache) headers['cache-control'] = cache;
      if (req.method === 'HEAD') {
        record(200);
        res.writeHead(200, { ...headers, 'content-length': String(obj.body.length) });
        res.end();
        return;
      }
      // "bytes=a-b", or "bytes=a-" as a video player asks (decision 0089).
      const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(
          range[2] ? Number(range[2]) : obj.body.length - 1,
          obj.body.length - 1,
        );
        const part = obj.body.subarray(start, end + 1);
        record(206);
        res.writeHead(206, {
          ...headers,
          'content-range': `bytes ${String(start)}-${String(end)}/${String(obj.body.length)}`,
          'accept-ranges': 'bytes',
          'content-length': String(part.length),
        });
        res.end(part);
        return;
      }
      record(200);
      res.writeHead(200, { ...headers, 'content-length': String(obj.body.length) });
      res.end(obj.body);
    })().catch((err: unknown) => {
      if (!res.headersSent) fail(res, 500, `MockError ${String(err)}`);
    });
  });
  server.on('connection', (s) => {
    sockets.add(s);
    s.on('close', () => sockets.delete(s));
  });
  await new Promise<void>((resolve) => server.listen(o.port ?? 0, '127.0.0.1', resolve));
  const port = (server.address() as AddressInfo).port;
  const releaseHanging = () => {
    for (const res of hanging) res.destroy();
    hanging.clear();
  };

  return {
    endpoint: `http://127.0.0.1:${String(port)}`,
    bucket,
    region,
    accessKeyId,
    secretAccessKey,
    objects,
    requests,
    get cors() {
      return state.cors;
    },
    failCopies(n) {
      copyFailures = n;
    },
    async setFault(next) {
      if (fault === 'hang' && next !== 'hang') releaseHanging();
      if (fault === 'refuse' && next !== 'refuse')
        await new Promise<void>((resolve) => server.listen(port, '127.0.0.1', resolve));
      if (next === 'refuse' && fault !== 'refuse') {
        // Nothing listening on the port: a connection is refused outright.
        const closed = new Promise<void>((resolve) =>
          server.close(() => {
            resolve();
          }),
        );
        for (const s of sockets) s.destroy();
        await closed;
      }
      fault = next;
    },
    throttlePuts(size, bytesPerSecond) {
      slowPuts.set(size, bytesPerSecond);
    },
    holdPuts(size) {
      heldPuts.add(size);
    },
    killNextPut(size, after) {
      dyingPuts.set(size, after);
    },
    putObject(key, body, contentType, lastModified = new Date()) {
      objects.set(key, { body, contentType, lastModified });
    },
    async close() {
      releaseHanging();
      for (const s of sockets) s.destroy();
      if (fault !== 'refuse')
        await new Promise<void>((resolve) =>
          server.close(() => {
            resolve();
          }),
        );
    },
  };
}

/** The storage settings that point the s3 driver at this server. */
export const settingsFor = (m: S3Mock) => ({
  endpoint: m.endpoint,
  bucket: m.bucket,
  region: m.region,
  accessKeyId: m.accessKeyId,
  secretAccessKey: m.secretAccessKey,
  forcePathStyle: true,
});
