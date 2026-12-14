// Files sent straight from the browser to the private bucket (decision 0058).
// The API never receives the file: it issues a short-lived signed PUT, the
// browser sends the bytes to the bucket, and the API checks the object before
// it records anything. Without a bucket (development, tests, CI) the server
// says 'inline' and the older path, the file inside the request, is used.
import { z } from 'zod';
import { DocumentKind } from './content.ts';

/** 'direct': to the bucket with a signed URL. 'inline': inside the request, as before. */
export const UploadMode = z.enum(['inline', 'direct']);
export type UploadMode = z.infer<typeof UploadMode>;

/** The only types a file may be declared as; its own first bytes still decide. */
export const UPLOAD_CONTENT_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;
export const UploadContentType = z.enum(UPLOAD_CONTENT_TYPES);
export type UploadContentType = z.infer<typeof UploadContentType>;

/** The largest file, in bytes (8 MB). The same limit as DOCUMENT_MAX_BYTES. */
export const UPLOAD_MAX_BYTES = 8 * 1024 * 1024;

const Sha256Hex = z.string().regex(/^[0-9a-f]{64}$/);

/** What the browser says about the file before it sends it. */
const UploadFile = {
  contentType: UploadContentType,
  size: z.number().int().min(1).max(UPLOAD_MAX_BYTES),
  /** Of the exact bytes it will send, worked out in the browser (crypto.subtle). */
  sha256: Sha256Hex,
};

/** A visitor's document, before sign-in. */
export const EntryUploadRequest = z.strictObject({
  kind: DocumentKind,
  /** The last day it covers, as the visitor typed it. */
  expiresOn: z.iso.date(),
  ...UploadFile,
});
export type EntryUploadRequest = z.input<typeof EntryUploadRequest>;

/** A document staff add after sign-in (decision 0045); the kind is in the path. */
export const LateUploadRequest = z.strictObject({ expiresOn: z.iso.date(), ...UploadFile });
export type LateUploadRequest = z.input<typeof LateUploadRequest>;

/** A carrier's bill of lading (decision 0047). */
export const BookingUploadRequest = z.strictObject(UploadFile);
export type BookingUploadRequest = z.input<typeof BookingUploadRequest>;

/** Where and how to send the file. Valid for 10 minutes; nothing else secret in it. */
export const UploadTicket = z.object({
  uploadId: z.uuid(),
  url: z.url(),
  method: z.literal('PUT'),
  /** Send exactly these headers with the PUT; they are part of the signature. */
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime({ offset: true }),
});
export type UploadTicket = z.infer<typeof UploadTicket>;

/** A new signed PUT for the same file slot, after a failed send. */
export const UploadRetryRequest = z.strictObject({ uploadId: z.uuid() });
export type UploadRetryRequest = z.input<typeof UploadRetryRequest>;

/** Staff attaching a sent file to a visit, or a carrier to a booking. */
export const AttachUploadRequest = z.strictObject({ uploadId: z.uuid() });
export type AttachUploadRequest = z.input<typeof AttachUploadRequest>;

/**
 * Where a sent file stands, as staff and the visitor are shown it:
 * received (checked and on file), waiting (not checked yet: the send is still
 * going, or the bucket was slow), not received (30 minutes passed without it).
 */
export const UploadStatus = z.enum(['received', 'waiting', 'not_received']);
export type UploadStatus = z.infer<typeof UploadStatus>;

/** A file still on its way, listed beside the ones received. */
export const PendingFile = z.object({
  uploadId: z.uuid(),
  status: z.enum(['waiting', 'not_received']),
  createdAt: z.iso.datetime({ offset: true }),
});
export type PendingFile = z.infer<typeof PendingFile>;

/** The storage monitor's answer (GET /api/health/storage). Never a secret. */
export const StorageHealth = z.object({
  storage: z.enum(['ok', 'degraded', 'off']),
  breaker: z.enum(['closed', 'open', 'half-open']),
  errors5m: z.number().int(),
  p95Ms5m: z.number().int(),
  pendingUploads: z.number().int(),
  failedUploads24h: z.number().int(),
});
export type StorageHealth = z.infer<typeof StorageHealth>;
