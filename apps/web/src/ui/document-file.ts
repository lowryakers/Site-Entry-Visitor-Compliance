// A certificate's file, made ready to send: used by the visitor's document step
// and by staff adding a late document (decision 0045), so both apply the same
// size limit and the same photo shrinking.

/** The largest file sent; matches the API's limit (DOCUMENT_MAX_BYTES). */
export const DOCUMENT_MAX_BYTES = 8 * 1024 * 1024;
/** Photos are shrunk to this many pixels on their longer side: plenty to read, small to send. */
const PHOTO_MAX_EDGE = 2000;

/** The file as it will be sent, or why it cannot be. */
export type PreparedDocument = { blob: Blob } | { error: 'tooLarge' | 'unreadable' };

/** A phone photo is several megabytes; re-encoded smaller it sends in a moment on a weak signal. */
async function shrink(file: File): Promise<Blob> {
  if (file.type === 'application/pdf') return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, PHOTO_MAX_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (b) => {
        if (b) resolve(b);
        else reject(new Error('unreadable'));
      },
      'image/jpeg',
      0.85,
    );
  });
}

/** Shrinks a photo, keeps a PDF, and checks the size the API accepts. */
export async function prepareDocument(file: File): Promise<PreparedDocument> {
  try {
    const blob = await shrink(file);
    return blob.size > DOCUMENT_MAX_BYTES ? { error: 'tooLarge' } : { blob };
  } catch {
    return { error: 'unreadable' };
  }
}

export async function toBase64(blob: Blob): Promise<string> {
  const url = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () => {
      reject(new Error('unreadable'));
    };
    reader.readAsDataURL(blob);
  });
  return url.slice(url.indexOf(',') + 1);
}
