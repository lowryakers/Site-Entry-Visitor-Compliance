// Photo metadata is removed on the server before any image goes to an AI
// provider (decision 0108), whatever path the upload took. A phone photo can
// carry where it was taken (EXIF GPS), the device, the time and a thumbnail of
// the uncropped picture; none of that is needed to read a page.
//
// No image library: the three formats an upload may be (JPEG, PNG, WebP) keep
// their metadata in separate, well-delimited blocks, so the pixels are copied
// unchanged and only those blocks are left out. The format is decided by the
// file's own first bytes, never by what it was declared as. A file that does
// not parse is refused (MetadataNotRemovable): it is then never sent.

export type ImageContentType = 'image/jpeg' | 'image/png' | 'image/webp';

export class MetadataNotRemovable extends Error {
  override name = 'MetadataNotRemovable';
}

/** The image's type from its first bytes, or null when it is none of the three. */
export function sniffImage(data: Buffer): ImageContentType | null {
  if (data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff)
    return 'image/jpeg';
  if (data.length >= 8 && data.subarray(0, 8).equals(PNG_SIGNATURE)) return 'image/png';
  if (
    data.length >= 12 &&
    data.toString('latin1', 0, 4) === 'RIFF' &&
    data.toString('latin1', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  return null;
}

/** The same picture without its metadata, and its real type. Throws MetadataNotRemovable. */
export function stripImageMetadata(data: Buffer): { contentType: ImageContentType; data: Buffer } {
  const contentType = sniffImage(data);
  try {
    switch (contentType) {
      case 'image/jpeg':
        return { contentType, data: stripJpeg(data) };
      case 'image/png':
        return { contentType, data: stripPng(data) };
      case 'image/webp':
        return { contentType, data: stripWebp(data) };
      default:
        throw new MetadataNotRemovable('not a JPEG, PNG or WebP image');
    }
  } catch (err) {
    if (err instanceof MetadataNotRemovable) throw err;
    throw new MetadataNotRemovable('the image could not be parsed');
  }
}

// ── JPEG ────────────────────────────────────────────────────────────────────
// Segments before and between scans are kept only if they describe the
// pixels: quantisation and Huffman tables, frame and scan headers, restart
// interval, JFIF (APP0), an ICC colour profile (APP2 "ICC_PROFILE") and
// Adobe's colour transform (APP14). EXIF and XMP (APP1), MPF and FlashPix
// (other APP2), IPTC and Photoshop (APP13), every other APPn and comments are
// dropped. Anything after the end-of-image marker is dropped too: phones put
// extra images there (MPF, depth maps), each with its own EXIF.
//
// The one EXIF value kept is the orientation, so a phone photo is not read on
// its side: a fresh EXIF block holding only that tag replaces the original.

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const APP1 = 0xe1;
const APP2 = 0xe2;
const APP14 = 0xee;

function keepJpegSegment(marker: number, body: Buffer): boolean {
  if (marker === APP0 || marker === APP14) return true;
  if (marker === APP2) return body.toString('latin1', 0, 12) === 'ICC_PROFILE\0';
  if (marker >= APP0 && marker <= 0xef) return false; // every other APPn
  if (marker === 0xfe) return false; // COM
  return true; // tables, frame and scan headers, DRI
}

/** The Orientation tag (1 to 8) from an APP1 EXIF body, or undefined. */
function exifOrientation(body: Buffer): number | undefined {
  if (body.toString('latin1', 0, 6) !== 'Exif\0\0') return undefined;
  const tiff = body.subarray(6);
  if (tiff.length < 8) return undefined;
  const order = tiff.toString('latin1', 0, 2);
  if (order !== 'II' && order !== 'MM') return undefined;
  const le = order === 'II';
  const u16 = (o: number) => (le ? tiff.readUInt16LE(o) : tiff.readUInt16BE(o));
  const u32 = (o: number) => (le ? tiff.readUInt32LE(o) : tiff.readUInt32BE(o));
  const ifd = u32(4);
  if (ifd + 2 > tiff.length) return undefined;
  const count = u16(ifd);
  for (let i = 0; i < count; i++) {
    const entry = ifd + 2 + i * 12;
    if (entry + 12 > tiff.length) return undefined;
    if (u16(entry) === 0x0112 && u16(entry + 2) === 3) {
      const value = u16(entry + 8);
      return value >= 1 && value <= 8 ? value : undefined;
    }
  }
  return undefined;
}

/** An APP1 segment whose EXIF holds the orientation and nothing else. */
function orientationSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1');
  tiff.writeUInt16BE(42, 2);
  tiff.writeUInt32BE(8, 4); // IFD0 right after the header
  tiff.writeUInt16BE(1, 8); // one entry
  tiff.writeUInt16BE(0x0112, 10); // Orientation
  tiff.writeUInt16BE(3, 12); // SHORT
  tiff.writeUInt32BE(1, 14); // one value
  tiff.writeUInt16BE(orientation, 18); // left-justified in the value field
  tiff.writeUInt32BE(0, 22); // no next IFD
  const body = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff]);
  const header = Buffer.from([0xff, APP1, 0, 0]);
  header.writeUInt16BE(body.length + 2, 2);
  return Buffer.concat([header, body]);
}

function stripJpeg(data: Buffer): Buffer {
  const out: Buffer[] = [data.subarray(0, 2)]; // SOI
  let orientation: number | undefined;
  let afterApp0 = 1; // where the orientation segment goes: after a leading APP0
  let i = 2;
  let inScan = false;
  for (;;) {
    if (inScan) {
      // Entropy-coded data: copy up to the next real marker.
      const start = i;
      while (i < data.length) {
        if (data[i] === 0xff && i + 1 < data.length) {
          const next = data[i + 1] ?? 0;
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
            i += next === 0xff ? 1 : 2;
            continue;
          }
          break;
        }
        i++;
      }
      if (i >= data.length) throw new MetadataNotRemovable('no end-of-image marker');
      out.push(data.subarray(start, i));
      inScan = false;
    }
    if (i + 1 >= data.length || data[i] !== 0xff) throw new MetadataNotRemovable('bad marker');
    // Fill bytes before a marker are allowed.
    while (data[i + 1] === 0xff) i++;
    const marker = data[i + 1] ?? 0;
    if (marker === EOI) {
      out.push(data.subarray(i, i + 2));
      break; // anything after the image is dropped
    }
    if (marker === SOI || (marker >= 0xd0 && marker <= 0xd7) || marker === 0x01) {
      i += 2; // markers without a length: none belongs here; skip it
      continue;
    }
    if (i + 4 > data.length) throw new MetadataNotRemovable('truncated segment');
    const length = data.readUInt16BE(i + 2);
    if (length < 2 || i + 2 + length > data.length)
      throw new MetadataNotRemovable('segment runs past the end');
    const segment = data.subarray(i, i + 2 + length);
    const body = segment.subarray(4);
    if (marker === APP1 && orientation === undefined) orientation = exifOrientation(body);
    if (keepJpegSegment(marker, body)) {
      out.push(segment);
      if (marker === APP0 && out.length === 2) afterApp0 = 2;
    }
    i += 2 + length;
    if (marker === SOS) inScan = true;
  }
  if (orientation !== undefined && orientation !== 1)
    out.splice(afterApp0, 0, orientationSegment(orientation));
  return Buffer.concat(out);
}

// ── PNG ─────────────────────────────────────────────────────────────────────
// Only the chunks that make up the picture and its colour are kept. Text
// chunks (tEXt, zTXt, iTXt, which hold XMP too), eXIf, tIME and anything else
// are dropped, as is anything after IEND.

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_KEEP = new Set([
  'IHDR',
  'PLTE',
  'IDAT',
  'IEND',
  'tRNS',
  'gAMA',
  'cHRM',
  'sRGB',
  'iCCP',
  'sBIT',
  'pHYs',
  'bKGD',
]);

function stripPng(data: Buffer): Buffer {
  const out: Buffer[] = [PNG_SIGNATURE];
  let i = 8;
  for (;;) {
    if (i + 12 > data.length) throw new MetadataNotRemovable('no IEND chunk');
    const length = data.readUInt32BE(i);
    const type = data.toString('latin1', i + 4, i + 8);
    const end = i + 12 + length;
    if (end > data.length) throw new MetadataNotRemovable('chunk runs past the end');
    if (PNG_KEEP.has(type)) out.push(data.subarray(i, end));
    i = end;
    if (type === 'IEND') break;
  }
  return Buffer.concat(out);
}

// ── WebP ────────────────────────────────────────────────────────────────────
// A RIFF file of chunks. EXIF and XMP chunks are dropped and the extended
// header's flags for them cleared; the file's size is written again.

function stripWebp(data: Buffer): Buffer {
  const declared = data.readUInt32LE(4) + 8;
  if (declared > data.length || declared < 12) throw new MetadataNotRemovable('bad RIFF size');
  const chunks: Buffer[] = [];
  let i = 12;
  while (i < declared) {
    if (i + 8 > declared) throw new MetadataNotRemovable('truncated chunk');
    const fourcc = data.toString('latin1', i, i + 4);
    const size = data.readUInt32LE(i + 4);
    const end = i + 8 + size + (size % 2);
    if (end > declared) throw new MetadataNotRemovable('chunk runs past the end');
    if (fourcc !== 'EXIF' && fourcc !== 'XMP ') {
      const chunk = Buffer.from(data.subarray(i, end));
      // VP8X flags: bit 3 EXIF, bit 2 XMP.
      if (fourcc === 'VP8X' && size >= 1) chunk[8] = (chunk[8] ?? 0) & ~0x0c;
      chunks.push(chunk);
    }
    i = end;
  }
  const body = Buffer.concat(chunks);
  const header = Buffer.alloc(12);
  header.write('RIFF', 0, 'latin1');
  header.writeUInt32LE(body.length + 4, 4);
  header.write('WEBP', 8, 'latin1');
  return Buffer.concat([header, body]);
}
