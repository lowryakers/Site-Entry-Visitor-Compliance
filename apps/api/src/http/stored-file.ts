// A file kept in the bucket, opened by staff (decision 0058): the route has
// already checked who may see it and read only its key and type inside its
// transaction. Here, after that transaction, the browser is sent on to a
// signed GET valid 60 seconds. The file never passes through the API.
import type { FastifyReply } from 'fastify';
import { HttpError } from './http-error.ts';
import { StorageUnavailable, type Storage } from '../storage/index.ts';

export const DOWNLOAD_TTL_SECONDS = 60;

export async function redirectToStoredFile(
  reply: FastifyReply,
  storage: Storage,
  file: { storageKey: string; contentType: string; filename: string },
): Promise<FastifyReply> {
  let url: string;
  try {
    url = await storage.presignGet(
      file.storageKey,
      { contentType: file.contentType, filename: file.filename },
      DOWNLOAD_TTL_SECONDS,
    );
  } catch (err) {
    if (err instanceof StorageUnavailable)
      throw new HttpError(
        503,
        'storage_unavailable',
        'This file is unavailable right now. Try again in a minute.',
      );
    throw err;
  }
  return (
    reply
      .code(302)
      .header('location', url)
      .header('cache-control', 'no-store')
      // The signed address never leaves in a Referer from the file's tab.
      .header('referrer-policy', 'no-referrer')
      .send()
  );
}
