// "See how it works" (decision 0050): the video on the front page, served from
// our own origin with no change to the Content Security Policy.
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Database } from '../../src/db/database.ts';
import { CONTENT_SECURITY_POLICY } from '../../src/http/security-headers.ts';
import { buildServer, DEFAULT_PUBLIC_URL } from '../../src/server.ts';
import { HOW_IT_WORKS } from '../../src/site/how-it-works.gen.ts';
import { VIDEO_TEXT } from '../../src/site/video.ts';
import { runtimeDatabase } from '../support/db.ts';
import { SCENES, transcript, captions, fileOf } from '../../../web/video/scenes.ts';
import { transcriptModule } from '../../../web/video/generate.ts';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

let db: Database;
let root: string;
const host = { host: new URL(DEFAULT_PUBLIC_URL).host };
const MP4 = Buffer.alloc(10_000, 7);
beforeAll(() => {
  db = runtimeDatabase();
  root = mkdtempSync(join(tmpdir(), 'web-'));
  writeFileSync(join(root, 'index.html'), '<!doctype html><title>app</title>');
  mkdirSync(join(root, 'media'));
  writeFileSync(join(root, 'media', HOW_IT_WORKS.core.mp4), MP4);
  writeFileSync(join(root, 'media', HOW_IT_WORKS.core.en), captions('core', 'en'));
});
afterAll(async () => {
  await db.destroy();
});

async function server(schedulingEnabled = false): Promise<FastifyInstance> {
  return buildServer({ db, logLevel: 'silent', webRoot: root, schedulingEnabled });
}

describe('the how-it-works video', () => {
  it('CSP unchanged', () => {
    // Media and caption tracks fall back to default-src 'self'; the poster is img-src 'self'.
    expect(CONTENT_SECURITY_POLICY).toBe(
      "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    );
  });

  it('video element has a captions track', async () => {
    for (const scheduling of [false, true]) {
      const app = await server(scheduling);
      const html = (await app.inject({ method: 'GET', url: '/' })).body;
      await app.close();
      const cut = scheduling ? HOW_IT_WORKS.full : HOW_IT_WORKS.core;
      // One poster, picked by shape: a <picture> behind the player, so only the
      // shown shape's is fetched (a hidden <video>'s own poster would be too).
      // It only stands in for the video, so screen readers skip it.
      expect(html).toContain('<picture class="how-poster" aria-hidden="true">');
      expect(html).toContain(
        `<source media="(max-width:640px)" srcset="/media/${HOW_IT_WORKS.posterTall}" width="1080" height="1350">`,
      );
      expect(html).toContain(
        `<img src="/media/${HOW_IT_WORKS.poster}" alt="" width="1920" height="1080">`,
      );
      // No file named until the shape is known: one player, no source, both
      // addresses in data attributes, for /site/video-v4.js to pick from.
      const [player, noscript] = [
        html.slice(0, html.indexOf('<noscript>')),
        html.slice(html.indexOf('<noscript>'), html.indexOf('</noscript>')),
      ];
      const videos = player.match(/<video[^>]*>[\s\S]*?<\/video>/g) ?? [];
      expect(videos).toHaveLength(1);
      const video = videos[0] ?? '';
      const tag = /<video[^>]*>/.exec(video)?.[0] ?? '';
      for (const attr of ['controls', 'playsinline', 'preload="none"', 'hidden'])
        expect(tag, attr).toContain(attr);
      // With sound: the press that starts it allows it (the script falls back
      // to muted only if a browser still refuses).
      expect(tag).not.toContain('muted');
      expect(tag).toContain(`data-tall="/media/${cut.mp4Tall}"`);
      expect(tag).toContain(`data-wide="/media/${cut.mp4}"`);
      // Its labels in both languages, for the script to pick by the page's.
      for (const key of ['play', 'failed', 'open'] as const) {
        expect(tag).toContain(`data-${key}-en="${VIDEO_TEXT[key].en}"`);
        expect(tag).toContain(`data-${key}-es="${VIDEO_TEXT[key].es}"`);
      }
      expect(video).not.toContain('<source');
      // A clear inline poster only: the real one is the <picture>, fetched once.
      expect(tag).toContain('poster="data:image/gif;base64,');
      expect(tag).not.toContain('autoplay');
      // Outside <noscript>, no mp4 is a source or a link anywhere on the page
      // except the transcript's download link.
      const outside = html.replace(noscript, '');
      expect(outside.match(/src="[^"]*\.mp4"/g) ?? []).toEqual([]);
      expect(outside.match(/href="[^"]*\.mp4"/g) ?? []).toEqual([`href="/media/${cut.mp4}"`]);
      // Without JavaScript: one player with the wide file, and the download link.
      expect(noscript).toContain(`<source src="/media/${cut.mp4}" type="video/mp4">`);
      expect(noscript).not.toContain('muted');
      expect(noscript).not.toContain(cut.mp4Tall);
      expect(noscript).toContain(`<a href="/media/${cut.mp4}">`);
      // Both tracks, neither on by default: the English is in the picture.
      for (const part of [video, noscript]) {
        expect(part).toContain(
          `<track kind="captions" srclang="en" label="English" src="/media/${cut.en}">`,
        );
        expect(part).toContain(
          `<track kind="captions" srclang="es" label="Español" src="/media/${cut.es}">`,
        );
        expect(part).not.toContain(' default');
      }
      // The transcript, and no booking while scheduling is off for customers.
      for (const line of scheduling ? transcript('full') : transcript('core'))
        expect(html).toContain(line);
      const booking = SCENES.find((s) => s.id === 'booking')?.captions.en[0] ?? '';
      if (scheduling) expect(html).toContain(booking);
      else expect(html).not.toContain(booking);
      const other = HOW_IT_WORKS[scheduling ? 'core' : 'full'];
      expect(html).not.toContain(other.mp4 + '"');
      expect(html).not.toContain(other.mp4Tall + '"');
    }
  });

  it('has a Spanish line for every English one', () => {
    for (const [key, text] of Object.entries(VIDEO_TEXT)) {
      expect(text.en, key).not.toBe('');
      expect(text.es, key).not.toBe('');
    }
    for (const scene of SCENES)
      expect(scene.captions.es.length, scene.id).toBe(scene.captions.en.length);
  });

  it('the transcript module is what scenes.ts generates', () => {
    const file = fileURLToPath(new URL('../../src/site/how-it-works.gen.ts', import.meta.url));
    expect(readFileSync(file, 'utf8')).toBe(transcriptModule());
    expect(HOW_IT_WORKS.full.mp4).toBe(fileOf('full', 'mp4', 'wide'));
    expect(HOW_IT_WORKS.full.mp4Tall).toBe(fileOf('full', 'mp4', 'tall'));
  });

  it('each video has H.264 at level 4.1 and exactly one AAC stereo track as long as it', () => {
    for (const cut of [HOW_IT_WORKS.full, HOW_IT_WORKS.core])
      for (const name of [cut.mp4, cut.mp4Tall]) {
        const tracks = mp4Tracks(
          readFileSync(
            fileURLToPath(new URL(`../../../web/public/media/${name}`, import.meta.url)),
          ),
        );
        const video = tracks.filter((t) => t.handler === 'vide');
        const audio = tracks.filter((t) => t.handler === 'soun');
        expect(video, name).toHaveLength(1);
        expect(video[0]?.codec, name).toBe('avc1');
        expect(video[0]?.level, name).toBe(41);
        expect(audio, name).toHaveLength(1);
        expect(audio[0]?.codec, name).toBe('mp4a');
        expect(audio[0]?.channels, name).toBe(2);
        expect(audio[0]?.sampleRate, name).toBe(48_000);
        expect(Math.abs((audio[0]?.seconds ?? 0) - (video[0]?.seconds ?? 0)), name).toBeLessThan(
          0.1,
        );
      }
  });

  it('serves the versioned media for a year, captions as text/vtt, and byte ranges', async () => {
    const app = await server();
    const vtt = await app.inject({
      method: 'GET',
      url: `/media/${HOW_IT_WORKS.core.en}`,
      headers: host,
    });
    expect(vtt.statusCode).toBe(200);
    expect(vtt.headers['content-type']).toMatch(/^text\/vtt/);
    expect(vtt.headers['cache-control']).toContain('immutable');
    const part = await app.inject({
      method: 'GET',
      url: `/media/${HOW_IT_WORKS.core.mp4}`,
      headers: { ...host, range: 'bytes=0-1023' },
    });
    expect(part.statusCode).toBe(206);
    expect(part.headers['content-range']).toBe(`bytes 0-1023/${String(MP4.length)}`);
    expect(part.rawPayload.length).toBe(1024);
    expect(part.headers['content-type']).toBe('video/mp4');
    // A range past the end is the caller's mistake: 416, saying how long the
    // file is, never a server error.
    const past = await app.inject({
      method: 'GET',
      url: `/media/${HOW_IT_WORKS.core.mp4}`,
      headers: { ...host, range: 'bytes=9999999-' },
    });
    expect(past.statusCode).toBe(416);
    expect(past.headers['content-range']).toBe(`bytes */${String(MP4.length)}`);
    await app.close();
  });
});

interface Track {
  handler: string;
  codec: string;
  seconds: number;
  level?: number;
  channels?: number;
  sampleRate?: number;
}

/** The tracks of an MP4, read from its own boxes (no ffprobe needed in CI). */
function mp4Tracks(file: Buffer): Track[] {
  const boxes = (buf: Buffer, from: number, to: number) => {
    const out: { type: string; start: number; end: number }[] = [];
    for (let at = from; at + 8 <= to;) {
      let size = buf.readUInt32BE(at);
      const type = buf.toString('latin1', at + 4, at + 8);
      let head = 8;
      if (size === 1) {
        size = Number(buf.readBigUInt64BE(at + 8));
        head = 16;
      } else if (size === 0) size = to - at;
      out.push({ type, start: at + head, end: at + size });
      at += size;
    }
    return out;
  };
  const child = (buf: Buffer, parent: { start: number; end: number }, type: string, skip = 0) =>
    boxes(buf, parent.start + skip, parent.end).find((b) => b.type === type);
  const moov = boxes(file, 0, file.length).find((b) => b.type === 'moov');
  if (!moov) throw new Error('no moov box');
  return boxes(file, moov.start, moov.end)
    .filter((b) => b.type === 'trak')
    .map((trak) => {
      const mdia = child(file, trak, 'mdia');
      if (!mdia) throw new Error('no mdia box');
      const mdhd = child(file, mdia, 'mdhd');
      const hdlr = child(file, mdia, 'hdlr');
      if (!mdhd || !hdlr) throw new Error('no mdhd or hdlr box');
      const v1 = file[mdhd.start] === 1;
      const timescale = file.readUInt32BE(mdhd.start + (v1 ? 20 : 12));
      const duration = v1
        ? Number(file.readBigUInt64BE(mdhd.start + 24))
        : file.readUInt32BE(mdhd.start + 16);
      const handler = file.toString('latin1', hdlr.start + 8, hdlr.start + 12);
      const minf = child(file, mdia, 'minf');
      const stbl = minf && child(file, minf, 'stbl');
      const stsd = stbl && child(file, stbl, 'stsd');
      if (!stsd) throw new Error('no stsd box');
      const entry = boxes(file, stsd.start + 8, stsd.end)[0];
      if (!entry) throw new Error('no sample entry');
      const track: Track = { handler, codec: entry.type, seconds: duration / timescale };
      if (entry.type === 'mp4a') {
        track.channels = file.readUInt16BE(entry.start + 16);
        track.sampleRate = file.readUInt32BE(entry.start + 24) >>> 16;
      }
      if (entry.type === 'avc1') {
        const avcC = child(file, entry, 'avcC', 78);
        if (avcC) track.level = file.readUInt8(avcC.start + 3);
      }
      return track;
    });
}
