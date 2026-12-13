// Files sent the way a browser sends them (decision 0058): ask for a ticket,
// PUT the bytes to the signed URL, name the upload id afterwards.
import { createHash } from 'node:crypto';
import { UploadTicket } from '@app/shared';
import type { FastifyInstance } from 'fastify';
import { nextIp } from './accounts.ts';
import { fromOurSite } from './http.ts';

export const sha256 = (b: Buffer) => createHash('sha256').update(b).digest('hex');

/** A PDF of about `size` bytes: its first bytes say PDF. */
export const pdfOf = (size = 4096) =>
  Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(Math.max(0, size - 9), 0x20)]);

/** Bytes that are neither a photo nor a PDF, whatever they are declared as. */
export const htmlOf = (size = 2048) =>
  Buffer.concat([Buffer.from('<html><script>alert(1)</script>'), Buffer.alloc(size, 0x20)]);

export const day = (offset: number) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver' }).format(
    new Date(Date.now() + offset * 86_400_000),
  );

export async function ticketFrom(
  app: FastifyInstance,
  url: string,
  payload: object,
  headers: Record<string, string> = {},
  remoteAddress = nextIp(),
) {
  const res = await app.inject({
    method: 'POST',
    url,
    headers: { ...fromOurSite, ...headers },
    remoteAddress,
    payload,
  });
  return { res, ticket: res.statusCode === 200 ? UploadTicket.parse(res.json()) : null };
}

/** The browser's PUT, exactly as the ticket says unless told otherwise. */
export const putTo = (ticket: UploadTicket, body: Buffer, headers: Record<string, string> = {}) =>
  fetch(ticket.url, { method: 'PUT', body, headers: { ...ticket.headers, ...headers } });

export const fileRequest = (body: Buffer, contentType = 'application/pdf') => ({
  contentType,
  size: body.length,
  sha256: sha256(body),
});
