// "See how it works" (decision 0050): the video on the front page, served from
// our own origin with no change to the Content Security Policy.
import { existsSync, mkdirSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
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
import {
  SCENES,
  transcript,
  captions,
  fileOf,
  spokenOf,
  timeline,
  voiceGaps,
} from '../../../web/video/scenes.ts';
import {
  ANCHOR,
  headlineAnchor,
  PUSH,
  shotSeconds,
  zoomAt,
  zoomCorners,
  zoomWindow,
} from '../../../web/video/frame.ts';
import { transcriptModule } from '../../../web/video/generate.ts';
import { readFileSync, utimesSync } from 'node:fs';
import { createHash } from 'node:crypto';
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
  writeFileSync(join(root, 'media', HOW_IT_WORKS.core.es), captions('core', 'es'));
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
      // One visible player, started by the native control, never by script;
      // and its <noscript> twin for a browser without JavaScript.
      expect(html.match(/<noscript>/g)).toHaveLength(1);
      const videos = html.match(/<video[^>]*>[\s\S]*?<\/video>/g) ?? [];
      expect(videos).toHaveLength(2);
      const video = videos[0] ?? '';
      const tag = /<video[^>]*>/.exec(video)?.[0] ?? '';
      for (const attr of [
        'controls',
        'playsinline',
        'preload="metadata"',
        'aria-labelledby="how-h"',
      ])
        expect(tag, attr).toContain(attr);
      for (const attr of ['hidden', 'data-wide', 'data-tall', 'muted', 'autoplay'])
        expect(tag, attr).not.toContain(attr);
      // A clear inline poster only: the real one is the <picture>, fetched once.
      expect(tag).toContain('poster="data:image/gif;base64,');
      // No <source> and no media query anywhere in the player (version 6):
      // the script picks one file, before it loads, from these two.
      expect(video).not.toContain('<source');
      expect(video).not.toMatch(/ media="/);
      expect(video).toContain(`data-src-wide="/media/${cut.mp4}"`);
      expect(video).toContain(`data-src-tall="/media/${cut.mp4Tall}"`);
      // The scripted player has no src of its own; without JavaScript the
      // <noscript> player plays the wide file.
      const scripted = /<video class="how-video" [^>]*>/.exec(video)?.[0] ?? '';
      expect(scripted).not.toMatch(/\ssrc=/);
      for (const attr of ['controls', 'playsinline', 'preload="metadata"'])
        expect(scripted).toContain(attr);
      const noscript = /<noscript>([\s\S]*?)<\/noscript>/.exec(html)?.[1] ?? '';
      expect(noscript).toContain(`src="/media/${cut.mp4}"`);
      expect(noscript).not.toContain(cut.mp4Tall);
      // The fallback inside the player, and the transcript's download link.
      expect(video).toContain(`<a href="/media/${cut.mp4}">${VIDEO_TEXT.download.en}</a>`);
      // The scripted player has no <track> in its HTML (a <track> child breaks
      // playback on iOS 18.7, decision 0062): video-v10.js adds both after the
      // metadata loads, from these attributes. The <noscript> player keeps them.
      const scriptedPlayer =
        /<video class="how-video" [^>]*>[\s\S]*?<\/video>/.exec(video)?.[0] ?? '';
      expect(scriptedPlayer).not.toContain('<track');
      expect(scripted).toContain(`data-track-en="/media/${cut.en}"`);
      expect(scripted).toContain(`data-track-es="/media/${cut.es}"`);
      expect(noscript).toContain(
        `<track kind="captions" srclang="en" label="English" src="/media/${cut.en}">`,
      );
      expect(noscript).toContain(
        `<track kind="captions" srclang="es" label="Español" src="/media/${cut.es}">`,
      );
      expect(video).not.toContain(' default');
      // The Captions button (decision 0118): under the player, hidden until the
      // script runs, not pressed (English captions off by default), named in
      // both languages.
      const cc =
        /<button type="button" class="how-cc"[^>]*>[\s\S]*?<\/button>/.exec(html)?.[0] ?? '';
      expect(cc).toContain('aria-pressed="false"');
      expect(cc).toContain(' hidden ');
      expect(cc).toContain(`data-captions-en="${VIDEO_TEXT.captions.en}"`);
      expect(cc).toContain(`data-captions-es="${VIDEO_TEXT.captions.es}"`);
      expect(cc).toContain('<span class="how-cc-badge" aria-hidden="true">CC</span>');
      expect(html.indexOf('class="how-cc"')).toBeGreaterThan(html.indexOf('</noscript>'));
      // The live region the watcher fills, with its lines in both languages.
      const status = /<div class="how-status" role="status"[^>]*>/.exec(html)?.[0] ?? '';
      expect(status).not.toBe('');
      for (const key of ['failed', 'open', 'code'] as const) {
        expect(status).toContain(`data-${key}-en="${VIDEO_TEXT[key].en}"`);
        expect(status).toContain(`data-${key}-es="${VIDEO_TEXT[key].es}"`);
      }
      // The watcher, deferred and from our own origin.
      expect(html).toContain('<script src="/site/video-v10.js" defer></script>');
      // Every /media file the page names is a file in the web app.
      for (const name of new Set([...html.matchAll(/"\/media\/([^"]+)"/g)].map((m) => m[1] ?? '')))
        expect(
          existsSync(fileURLToPath(new URL(`../../../web/public/media/${name}`, import.meta.url))),
          name,
        ).toBe(true);
      // The transcript, and no booking while scheduling is off for customers.
      for (const line of scheduling ? transcript('full') : transcript('core'))
        expect(html).toContain(line);
      const booking = SCENES.find((s) => s.id === 'booking')?.voice.en[0] ?? '';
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
    for (const scene of SCENES) {
      expect(scene.voice.es.length, scene.id).toBe(scene.voice.en.length);
      for (const line of scene.voice.es) expect(line, scene.id).not.toBe('');
    }
  });

  it('draws one shot per spoken line, each with a short headline and one key phrase', () => {
    // Decision 0118: no spoken words in the pictures, a 3-to-6-word headline
    // per shot instead, its key phrase (**…**) in Sunset Orange naming what the
    // ring marks. Decision 0121: the hook opens the video, the opener follows it
    // as the setup scene's first shot and appears nowhere else, and the wrap
    // ends it, before the end card.
    expect(SCENES[0]?.id).toBe('hook');
    expect(SCENES[1]?.id).toBe('setup');
    expect(SCENES.at(-1)?.id).toBe('wrap');
    for (const id of ['hook', 'wrap'])
      expect(SCENES.find((s) => s.id === id)?.cuts, id).toEqual(['full', 'core']);
    SCENES.forEach((scene, n) => {
      expect(scene.shots.length, scene.id).toBe(scene.voice.en.length);
      scene.shots.forEach((shot, i) => {
        if (shot.kind === 'opener') {
          expect([n, i], scene.id).toEqual([1, 0]);
          return;
        }
        // A headline is 3 to 6 words; a type-only beat 1 to 4, or up to 7 for
        // the hook's question and the wrap's line.
        const words = shot.headline.replace(/\*\*/g, '').split(/\s+/);
        expect(words.length, shot.headline).toBeGreaterThanOrEqual(shot.kind === 'type' ? 1 : 3);
        expect(words.length, shot.headline).toBeLessThanOrEqual(
          shot.kind === 'type' ? (['hook', 'wrap'].includes(scene.id) ? 7 : 4) : 6,
        );
        expect(shot.headline.match(/\*\*[^*]+\*\*/g), shot.headline).toHaveLength(1);
        if (shot.kind === 'screen') expect(scene.clip, scene.id).toBeUndefined();
      });
    });
  });

  it('times every cut to its voice: a lead-in on each screen, a readable hold after every line', () => {
    // Decision 0121 (v10): every line has a shot of its own. A screen shot (a
    // screenshot and its ring) opens 0.25 to 0.35 s before its line's first
    // word and holds 1.4 to 1.6 s past its line before the next shot opens; a
    // type-only beat or the opener opens on its first word and holds 0.8 to
    // 1.0 s, the wrap too before the end card. No shot has two lines, so no
    // gap inside a shot can pass 0.4 s. The limits are written here, not read
    // from scenes.ts.
    for (const scene of SCENES) expect(scene.shots.length, scene.id).toBe(scene.voice.en.length);
    for (const cut of ['full', 'core'] as const) {
      const { lines, endCard, total } = timeline(cut);
      const gaps = voiceGaps(cut);
      expect(gaps.filter((g) => g.kind === 'end')).toHaveLength(1);
      gaps.forEach(({ after, shot, gap, hold, lead }, i) => {
        const where = `${cut}: after "${after}"`;
        expect(hold, where).toBeGreaterThan(0);
        if (shot === 'screen') {
          expect(hold, `${where}: screen hold`).toBeGreaterThanOrEqual(1.4);
          expect(hold, `${where}: screen hold`).toBeLessThanOrEqual(1.6);
        } else {
          expect(hold, `${where}: type hold`).toBeGreaterThanOrEqual(0.8);
          expect(hold, `${where}: type hold`).toBeLessThanOrEqual(1.0);
        }
        // The next shot's lead-in: 0.25 to 0.35 s for a screen, none otherwise.
        const next = lines[i + 1];
        if (next?.shot.kind === 'screen') {
          expect(lead, `${where}: lead-in`).toBeGreaterThanOrEqual(0.25);
          expect(lead, `${where}: lead-in`).toBeLessThanOrEqual(0.35);
        } else expect(lead, `${where}: lead-in`).toBe(0);
        expect(gap, where).toBeCloseTo(hold + lead, 9);
      });
      // The hook is one beat of 2 to 3.3 s.
      const hook = lines.filter((l) => l.scene === 'hook');
      expect(hook).toHaveLength(1);
      expect(hook[0]?.until ?? 0).toBeGreaterThanOrEqual(2);
      expect(hook[0]?.until ?? 9).toBeLessThanOrEqual(3.3);
      lines.forEach((line, i) => {
        // Each line is as long as its measured clip, its shot opens at its cut
        // and runs to the next one's, and every cut is on a frame.
        expect(line.end - line.start, line.text).toBeCloseTo(spokenOf(line.text), 6);
        expect(line.until, line.text).toBe(lines[i + 1]?.cut ?? endCard);
        expect(line.start * 30, line.text).toBeCloseTo(
          i === 0 ? 3 : Math.round(line.start * 30),
          6,
        );
        expect(line.cut * 30, line.text).toBeCloseTo(Math.round(line.cut * 30), 6);
      });
      // The shots, cut together from the video's start, open each at its cut
      // (a screen's lead before its first word, any other on it) and fill the
      // cut exactly.
      let at = 0;
      lines.forEach((line, i) => {
        if (i) {
          expect(at, line.text).toBeCloseTo(line.cut, 9);
          expect(line.start - at, line.text).toBeCloseTo(line.shot.kind === 'screen' ? 0.3 : 0, 9);
        }
        at += shotSeconds(lines, i, 3.5);
      });
      expect(at).toBeCloseTo(total, 9);
      expect(total).toBeCloseTo(endCard + 3.5, 6);
      expect(HOW_IT_WORKS[cut].seconds).toBe(Math.round(total * 1000) / 1000);
    }
  });

  it('pins every headline but the opener’s to one anchor, so it never jumps at a cut', () => {
    // Decision 0121: the same left edge and top line in every shot, the hook,
    // the type-only beats and the wrap included, in both shapes; the opener
    // keeps its own centred layout (and the end card, which is not a shot).
    for (const shape of ['wide', 'tall'] as const) {
      const anchors = SCENES.flatMap((s) => s.shots)
        .filter((shot) => shot.kind !== 'opener')
        .map((shot) => headlineAnchor(shape, shot));
      expect(anchors.length).toBeGreaterThan(10);
      for (const anchor of anchors) expect(anchor).toEqual(ANCHOR[shape]);
      expect(headlineAnchor(shape, { kind: 'opener' })).toBeNull();
      // Every number of the anchor is a whole pixel, inside the frame's safe
      // margins and clear of the header bar.
      const a = ANCHOR[shape];
      for (const n of [a.x, a.y, a.w, a.h, a.font]) expect(Number.isInteger(n)).toBe(true);
      expect(a.x).toBeGreaterThanOrEqual(shape === 'wide' ? 96 : 54);
      expect(a.y).toBeGreaterThan(80);
    }
    // assemble.ts draws every headline from the anchor: no other box of its own.
    const assemble = readFileSync(
      fileURLToPath(new URL('../../../web/video/assemble.ts', import.meta.url)),
      'utf8',
    );
    expect(assemble).toContain('title: ANCHOR.wide');
    expect(assemble).toContain('title: ANCHOR.tall');
    expect(assemble).not.toMatch(/align-items:center;justify-content:\$\{wide/);
  });

  it('pushes in on a continuous, eased scale with no whole-pixel rounding', () => {
    // Decision 0121: v8 rounded the push-in's size to whole pixels each frame,
    // so the screen and its ring wobbled 1 to 2 px. The scale is now a smooth
    // function of time, and the ffmpeg corners carry no rounding.
    for (const seconds of [2.2, 3.7, 4.4, 5.8, 7.9]) {
      expect(zoomAt(0, seconds)).toBe(1);
      expect(zoomAt(seconds, seconds)).toBeCloseTo(1 + PUSH, 12);
      let last = zoomAt(0, seconds);
      const steps = 2000;
      let lastStep = zoomAt(seconds / steps, seconds) - last;
      for (let i = 1; i <= steps; i++) {
        const z = zoomAt((i / steps) * seconds, seconds);
        const step = z - last;
        // Never back, never a jump: each tiny step is near the one before it.
        expect(step).toBeGreaterThanOrEqual(0);
        expect(step).toBeLessThan((PUSH * 2) / steps);
        expect(Math.abs(step - lastStep)).toBeLessThan((PUSH * 0.02) / steps + 1e-12);
        last = z;
        lastStep = step;
      }
      // Eased but never at rest: its speed stays between 0.3 and 1.5 times the
      // shot's average, through the last 1.5 s (the hold) too, and it never
      // passes 1 + PUSH.
      const speed = (t: number) =>
        ((zoomAt(t + 1e-4, seconds) - zoomAt(t, seconds)) / 1e-4) * (seconds / PUSH);
      for (let t = 0; t < seconds - 1e-3; t += seconds / 200) {
        expect(speed(t), `speed at ${t.toFixed(2)} s`).toBeGreaterThan(0.3);
        expect(speed(t), `speed at ${t.toFixed(2)} s`).toBeLessThan(1.5);
        expect(zoomAt(t, seconds)).toBeLessThanOrEqual(1 + PUSH);
      }
      expect(speed(seconds - 1.5)).toBeGreaterThan(speed(seconds - 0.01));
      expect(speed(seconds / 2)).toBeGreaterThan(speed(0));
      // Frame by frame, at 30 fps, a point near the card's corner moves out by a
      // fraction of a pixel each frame and never comes back.
      const card = { w: 900, h: 700 };
      let x = 40;
      for (let f = 0; f <= Math.ceil(seconds * 30); f++) {
        const win = zoomWindow(f / 30, seconds, card.w, card.h);
        const at = ((40 - win.x) * card.w) / win.w;
        expect(at).toBeLessThanOrEqual(x + 1e-9);
        if (f) expect(x - at).toBeLessThan(0.5);
        x = at;
      }
    }
    const corners = Object.values(zoomCorners(3.7, 30, 1800, 1400)).join(' ');
    expect(corners).not.toMatch(/trunc|round|floor|ceil|lrint/);
    expect(corners).toContain('cos(PI*');
    // assemble.ts zooms with these corners, and with no rounded scale.
    const assemble = readFileSync(
      fileURLToPath(new URL('../../../web/video/assemble.ts', import.meta.url)),
      'utf8',
    );
    expect(assemble).toContain('zoomCorners(seconds, FPS');
    expect(assemble).toMatch(/perspective=\$\{corners\}:interpolation=cubic/);
    expect(assemble).not.toMatch(/scale=w='trunc|eval=frame:flags/);
  });

  it('the caption tracks and the transcript are the spoken lines', () => {
    for (const cut of ['full', 'core'] as const) {
      const spoken = SCENES.filter((s) => s.cuts.includes(cut));
      expect(transcript(cut)).toEqual(spoken.flatMap((s) => [...s.voice.en]));
      for (const language of ['en', 'es'] as const) {
        const file = HOW_IT_WORKS[cut][language];
        const vtt = readFileSync(
          fileURLToPath(new URL(`../../../web/public/media/${file}`, import.meta.url)),
          'utf8',
        );
        expect(vtt, file).toBe(captions(cut, language));
        const lines = vtt.split('\n').filter((l, i, all) => (all[i - 1] ?? '').includes('-->'));
        expect(lines, file).toEqual(spoken.flatMap((s) => [...s.voice[language]]));
      }
    }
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

  it('gives each video file a strong ETag from its content, the same on every server and deploy', async () => {
    const url = `/media/${HOW_IT_WORKS.core.mp4}`;
    const a = await server();
    const first = await a.inject({ method: 'GET', url, headers: host });
    await a.close();
    const etag = String(first.headers.etag);
    expect(etag).toMatch(/^"[0-9a-f]{32}"$/);
    expect(etag).toBe(`"${createHash('sha256').update(MP4).digest('hex').slice(0, 32)}"`);
    expect(first.headers['last-modified']).toBeUndefined();
    expect(first.headers['accept-ranges']).toBe('bytes');
    expect(first.headers['cache-control']).toBe('public, max-age=31536000, immutable');
    // A new deploy rewrites the file's time; the ETag does not change.
    utimesSync(
      join(root, 'media', HOW_IT_WORKS.core.mp4),
      new Date(),
      new Date(Date.now() + 60_000),
    );
    const b = await server();
    const again = await b.inject({ method: 'HEAD', url, headers: host });
    expect(again.headers.etag).toBe(etag);
    expect(again.headers['content-length']).toBe(String(MP4.length));
    expect(again.rawPayload.length).toBe(0);
    await b.close();
  });

  it('answers Safari’s If-Range with a 206 for its own ETag, and the whole file for any other', async () => {
    const url = `/media/${HOW_IT_WORKS.core.mp4}`;
    const app = await server();
    const etag = String((await app.inject({ method: 'HEAD', url, headers: host })).headers.etag);
    const ranged = (ifRange: string) =>
      app.inject({
        method: 'GET',
        url,
        headers: { ...host, range: 'bytes=0-1', 'if-range': ifRange },
      });
    const fresh = await ranged(etag);
    expect(fresh.statusCode).toBe(206);
    expect(fresh.headers['content-range']).toBe(`bytes 0-1/${String(MP4.length)}`);
    expect(fresh.headers.etag).toBe(etag);
    expect(fresh.rawPayload.length).toBe(2);
    for (const stale of [`W/${etag}`, '"older"', new Date().toUTCString()]) {
      const whole = await ranged(stale);
      expect(whole.statusCode, stale).toBe(200);
      expect(whole.headers['content-range'], stale).toBeUndefined();
      expect(whole.rawPayload.length, stale).toBe(MP4.length);
    }
    // The last 100 bytes, and a revalidation.
    const tail = await app.inject({
      method: 'GET',
      url,
      headers: { ...host, range: 'bytes=-100' },
    });
    expect(tail.statusCode).toBe(206);
    expect(tail.headers['content-range']).toBe(
      `bytes ${String(MP4.length - 100)}-${String(MP4.length - 1)}/${String(MP4.length)}`,
    );
    expect(tail.rawPayload.equals(MP4.subarray(MP4.length - 100))).toBe(true);
    const same = await app.inject({
      method: 'GET',
      url,
      headers: { ...host, 'if-none-match': etag },
    });
    expect(same.statusCode).toBe(304);
    await app.close();
  });

  it('keeps only the files the page names in public/media: no earlier version left behind', () => {
    // Every name carries -vN and is cached for a year, so a new version is a
    // new file, and the one it replaces is deleted in the same change
    // (decision 0116): a file nothing names is never shipped.
    const media = fileURLToPath(new URL('../../../web/public/media/', import.meta.url));
    const named = new Set<string>([HOW_IT_WORKS.poster, HOW_IT_WORKS.posterTall]);
    for (const cut of ['full', 'core'] as const)
      for (const key of ['mp4', 'mp4Tall', 'en', 'es'] as const) named.add(HOW_IT_WORKS[cut][key]);
    expect(readdirSync(media).sort()).toEqual([...named].sort());
    // The pictures' version and the posters' move together; the captions keep
    // theirs until their bytes change.
    expect(HOW_IT_WORKS.poster).toBe(`how-it-works-poster-v${String(HOW_IT_WORKS.version)}.jpg`);
  });

  it('serves the v7 captions like the videos: strong ETag, ranges, If-Range, never compressed', async () => {
    const app = await server();
    for (const name of [HOW_IT_WORKS.core.en, HOW_IT_WORKS.core.es]) {
      const url = `/media/${name}`;
      const whole = await app.inject({
        method: 'GET',
        url,
        headers: { ...host, 'accept-encoding': 'gzip, br' },
      });
      expect(whole.statusCode, name).toBe(200);
      expect(whole.headers['content-type']).toBe('text/vtt; charset=utf-8');
      expect(whole.headers['etag']).toMatch(/^"[0-9a-f]{32}"$/);
      expect(whole.headers['last-modified']).toBeUndefined();
      expect(whole.headers['content-encoding']).toBeUndefined();
      expect(whole.headers['accept-ranges']).toBe('bytes');
      const etag = String(whole.headers['etag']);
      const part = await app.inject({
        method: 'GET',
        url,
        headers: { ...host, range: 'bytes=0-1', 'accept-encoding': 'gzip, br', 'if-range': etag },
      });
      expect(part.statusCode).toBe(206);
      expect(part.headers['content-range']).toBe(`bytes 0-1/${String(whole.rawPayload.length)}`);
      expect(part.headers['content-encoding']).toBeUndefined();
      expect(part.body).toBe('WE');
      // A stale validator gets the whole file, as RFC 9110 says.
      const stale = await app.inject({
        method: 'GET',
        url,
        headers: { ...host, range: 'bytes=0-1', 'if-range': '"0"' },
      });
      expect(stale.statusCode).toBe(200);
    }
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
