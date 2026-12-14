// Shrinks a photo off the main thread (decision 0058), so the page stays
// responsive on a low-end phone while a 12-megapixel photo is re-encoded.
// Its own chunk: loaded only when a visitor chooses a photo.
interface ShrinkRequest {
  file: Blob;
  maxEdge: number;
  quality: number;
  /** Re-encode even a small photo (its type is not one the site keeps). */
  force: boolean;
  shrinkOverBytes: number;
}

type ShrinkReply =
  | { kind: 'kept'; width: number; height: number }
  | { kind: 'shrunk'; blob: Blob; width: number; height: number }
  | { kind: 'error' };

self.onmessage = async (event: MessageEvent<ShrinkRequest>) => {
  const { file, maxEdge, quality, force, shrinkOverBytes } = event.data;
  const reply = (r: ShrinkReply) => {
    self.postMessage(r);
  };
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const longest = Math.max(bitmap.width, bitmap.height);
    if (!force && file.size <= shrinkOverBytes && longest <= maxEdge) {
      reply({ kind: 'kept', width: bitmap.width, height: bitmap.height });
      bitmap.close();
      return;
    }
    const scale = Math.min(1, maxEdge / longest);
    const width = Math.max(1, Math.round(bitmap.width * scale));
    const height = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = new OffscreenCanvas(width, height);
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('no 2d context');
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();
    const blob = await canvas.convertToBlob({ type: 'image/jpeg', quality });
    reply({ kind: 'shrunk', blob, width, height });
  } catch {
    reply({ kind: 'error' });
  }
};
