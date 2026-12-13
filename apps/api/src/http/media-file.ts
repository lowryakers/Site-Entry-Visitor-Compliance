// The "See how it works" video files (decisions 0050, 0059), served by hand
// rather than by @fastify/static, for Safari on the iPhone:
//
// - a STRONG ETag, from the file's own SHA-256, worked out once per file. The
//   static server's ETag is weak (W/"size-mtime") and its mtime is the build's,
//   so the same immutable name got a different validator on every deploy and on
//   every instance. Safari resumes a video with Range + If-Range: a weak or
//   changed validator makes If-Range fail, the answer is a whole 200 where a
//   206 was expected, and Safari can give up with MEDIA_ERR_SRC_NOT_SUPPORTED;
// - no Last-Modified, so a date never stands in for the ETag in If-Range;
// - one byte range per request (206 with Content-Range), 416 when unsatisfiable,
//   Accept-Ranges always; anything else is the whole file (200);
// - the year-long immutable cache, since only versioned names come here.
//
// The caption tracks (.vtt) come here too from version 7 (decision 0062): the
// same validator and range handling, text/vtt, and never compressed (nothing
// here compresses, and a compressed body would break byte ranges).
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import type { FastifyReply, FastifyRequest } from 'fastify';

/** Versioned video files only: "media/<name>-v<n>.mp4". */
export const VERSIONED_MP4 = /^media\/[^/]+-v\d+\.mp4$/;
/** Versioned caption tracks served the same way: "media/<name>-v<n>.vtt", from v7. */
export const VERSIONED_VTT = /^media\/[^/]+-v(?:[7-9]|[1-9]\d+)\.vtt$/;

const TYPES: Record<string, string> = { mp4: 'video/mp4', vtt: 'text/vtt; charset=utf-8' };

const tags = new Map<string, { etag: string; size: number; mtimeMs: number }>();

/** The file's strong ETag: the first 32 hex digits of its SHA-256, quoted. */
async function strongTag(full: string): Promise<{ etag: string; size: number }> {
  const s = await stat(full);
  const known = tags.get(full);
  if (known && known.size === s.size && known.mtimeMs === s.mtimeMs) return known;
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(full)) hash.update(chunk as Buffer);
  const entry = { etag: `"${hash.digest('hex').slice(0, 32)}"`, size: s.size, mtimeMs: s.mtimeMs };
  tags.set(full, entry);
  return entry;
}

/** "bytes=a-b", "bytes=a-" or "bytes=-n", one range only; null if not one we serve. */
export function parseRange(
  header: string,
  size: number,
): { start: number; end: number } | 'bad' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!m) return null;
  const [, a = '', b = ''] = m;
  if (a === '' && b === '') return null;
  let start: number;
  let end: number;
  if (a === '') {
    const n = Number(b);
    if (n === 0) return 'bad';
    start = Math.max(0, size - n);
    end = size - 1;
  } else {
    start = Number(a);
    end = b === '' ? size - 1 : Math.min(Number(b), size - 1);
  }
  if (start >= size || start > end) return 'bad';
  return { start, end };
}

/** True when the request's If-None-Match names this ETag (or is "*"). */
const noneMatch = (header: string | undefined, etag: string) =>
  header !== undefined &&
  header.split(',').some((t) => {
    const v = t.trim();
    return v === '*' || v === etag || v === `W/${etag}`;
  });

export async function sendMediaFile(
  request: FastifyRequest,
  reply: FastifyReply,
  full: string,
): Promise<FastifyReply> {
  const { etag, size } = await strongTag(full);
  const type = TYPES[full.slice(full.lastIndexOf('.') + 1)] ?? 'application/octet-stream';
  void reply
    .header('content-type', type)
    .header('accept-ranges', 'bytes')
    .header('etag', etag)
    .header('cache-control', 'public, max-age=31536000, immutable');

  if (noneMatch(request.headers['if-none-match'], etag)) return reply.code(304).send();

  const rangeHeader = request.headers.range;
  // If-Range: the range only if the validator is this exact, strong ETag;
  // a date or any other validator gets the whole file, as RFC 9110 says.
  const raw = request.headers['if-range'];
  const ifRange = Array.isArray(raw) ? raw.join(',') : raw;
  const rangeFresh = ifRange === undefined || ifRange.trim() === etag;
  const range = rangeHeader && rangeFresh ? parseRange(rangeHeader, size) : null;

  if (range === 'bad') {
    return reply
      .code(416)
      .header('content-range', `bytes */${String(size)}`)
      .send();
  }
  const { start, end } = range ?? { start: 0, end: size - 1 };
  void reply.header('content-length', String(end - start + 1));
  if (range) {
    void reply
      .code(206)
      .header('content-range', `bytes ${String(start)}-${String(end)}/${String(size)}`);
  }
  // A HEAD request is this GET with the body left off by Fastify, headers kept.
  return reply.send(createReadStream(full, { start, end }));
}
