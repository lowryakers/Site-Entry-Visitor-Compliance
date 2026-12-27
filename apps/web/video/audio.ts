// The sound for "See how it works" (decision 0050): an English voiceover read
// from the spoken lines in scenes.ts (each scene's `voice`), over a soft pad
// made here in code, mixed and muxed onto the video without touching its frames.
//
// - Voice: Kokoro-82M v1.0, voice af_heart, run offline through kokoro-onnx
//   (tts-kokoro.py). Licences: the model and its voices are Apache-2.0
//   (hf.co/hexgrad/Kokoro-82M; trained on permissive or non-copyrighted audio,
//   per its model card; the American English voices carry no CC BY
//   attribution). kokoro-onnx is MIT. The espeak-ng phonemizer it uses is GPL,
//   but it runs only here, at build time, and nothing of it ships. No
//   attribution is needed in the product. Package versions and both model
//   files are pinned: a mismatch stops the build.
// - One clip per spoken line, starting 0.15 s after its cue and ending at
//   least 0.25 s before the cue ends. A clip that would run past that is sped
//   up, at most 1.15x; one that still would not fit stops the build.
// - Music: an I-vi-IV-V pad in C major from sine waves, no drums and no
//   melody. The same every time, so a rebuild makes the same file.
// - Mix: the music sits 18 dB under the voice while it speaks and 10 dB under
//   between lines, then the whole mix is set to -16 LUFS integrated with true
//   peaks at or under -1.5 dBTP. AAC-LC, 48 kHz stereo, 128 kb/s.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { cues, scenesOf, type Cut } from './scenes.ts';

const CLIPS = fileURLToPath(new URL('./clips/', import.meta.url));

/** The voice: the engine, and the voice within it. */
export const VOICE = { engine: 'kokoro-82m-v1.0', name: 'af_heart' };
/** Pinned: any other version or file stops the build (README, "The voice"). */
export const KOKORO = {
  packages: { 'kokoro-onnx': '0.6.1', onnxruntime: '1.32.0' },
  release: 'https://github.com/thewh1teagle/kokoro-onnx/releases/tag/model-files-v1.0',
  model: {
    file: 'kokoro-v1.0.onnx',
    sha256: '7d5df8ecf7d4b1878015a32686053fd0eebe2bc377234608764cc0ef3636a6c5',
  },
  voices: {
    file: 'voices-v1.0.bin',
    sha256: 'bca610b8308e8d99f32e6fe4197e7ec01679264efed0cac9140fe9c29f1fbf7d',
  },
};
const SPEED = 1.0;
/** Each line starts this long after its cue, so the card is up first. */
const LEAD = 0.15;
const MAX_TEMPO = 1.15;
/** Each line ends at least this long before its cue does. */
const TAIL = 0.25;
const RATE = 48_000;
const TARGET_LUFS = -16;
const TARGET_TP = -1.5;
/** The music under the voice: this far below it between lines and while it speaks. */
const MUSIC_UNDER = 10;
const MUSIC_DUCKED = 18;
const RAMP = 0.3;
/** dB kept below the true-peak target before AAC, whose encoding overshoots peaks. */
const HEADROOM = 1.5;

const run = (cmd: string, args: string[], input?: string, env?: Record<string, string>) => {
  const r = spawnSync(cmd, args, {
    input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    env: env ? { ...process.env, ...env } : process.env,
  });
  if (r.status !== 0) throw new Error(`${cmd} failed: ${r.stderr.slice(-2000)}`);
  return r;
};
const ffmpeg = (args: string[]) => run('ffmpeg', ['-nostdin', '-loglevel', 'error', '-y', ...args]);
export const durationOf = (file: string) =>
  Number(
    run('ffprobe', ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', file])
      .stdout,
  );

/** Integrated loudness (LUFS) and true peak (dBTP) of a file, by EBU R128. */
export function loudnessOf(file: string): { lufs: number; truePeak: number } {
  const r = spawnSync(
    'ffmpeg',
    ['-nostdin', '-nostats', '-i', file, '-af', 'ebur128=peak=true', '-f', 'null', '-'],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  );
  const summary = r.stderr.slice(r.stderr.lastIndexOf('Summary:'));
  const lufs = Number(/I:\s+(-?[\d.]+) LUFS/.exec(summary)?.[1]);
  const truePeak = Number(
    /Peak:\s+(-?[\d.]+) dBFS/.exec(summary.slice(summary.indexOf('True peak')))?.[1],
  );
  if (!Number.isFinite(lufs) || !Number.isFinite(truePeak))
    throw new Error(`could not measure ${file}`);
  return { lufs, truePeak };
}

const TTS = new URL('./tts-kokoro.py', import.meta.url).pathname;

/** The pinned Kokoro: its Python, model and voices, each checked. */
function kokoro(): { python: string; model: string; voices: string } {
  const python = process.env.KOKORO_PY ?? '';
  const model = process.env.KOKORO_MODEL ?? '';
  const voices = process.env.KOKORO_VOICES ?? '';
  if (!python || !model || !voices)
    throw new Error(
      'audio: set KOKORO_PY, KOKORO_MODEL and KOKORO_VOICES; see README, "The voice"',
    );
  const versions = run(python, [
    '-c',
    "import importlib.metadata as m; print(m.version('kokoro-onnx'), m.version('onnxruntime'))",
  ]).stdout.trim();
  const want = `${KOKORO.packages['kokoro-onnx']} ${KOKORO.packages.onnxruntime}`;
  if (versions !== want)
    throw new Error(`audio: kokoro-onnx and onnxruntime are ${versions}, not ${want}`);
  for (const [path, pin] of [
    [model, KOKORO.model],
    [voices, KOKORO.voices],
  ] as const) {
    if (!existsSync(path)) throw new Error(`audio: ${path} not found (${pin.file})`);
    const sha = createHash('sha256').update(readFileSync(path)).digest('hex');
    if (sha !== pin.sha256) throw new Error(`audio: ${path} is not ${pin.file} (sha256 ${sha})`);
  }
  return { python, model, voices };
}

export interface Spoken {
  text: string;
  start: number;
  seconds: number;
  tempo: number;
}

/** The voiceover for a cut: one clip per caption line, laid on its cue. */
function voiceover(cut: Cut, dir: string, total: number): { file: string; lines: Spoken[] } {
  const { python, model, voices } = kokoro();
  const lines: Spoken[] = [];
  const unfit: string[] = [];
  const clips: string[] = [];
  // A ready-made clip with its own sound (a testimonial) speaks for itself:
  // its lines are not read, its sound is laid at its scene instead (below).
  const speaking = new Set(
    scenesOf(cut)
      .filter((s) => s.clip?.sound)
      .map((s) => s.id),
  );
  cues(cut, 'en', 'voice').forEach((cue, i) => {
    if (speaking.has(cue.scene)) return;
    const raw = `${dir}line-${String(i)}.wav`;
    run(python, [TTS, '--voice', VOICE.name, '--out', raw, '--speed', String(SPEED)], cue.text, {
      KOKORO_MODEL: model,
      KOKORO_VOICES: voices,
    });
    const spoken = durationOf(raw);
    const start = cue.start + LEAD;
    const room = cue.end - start - TAIL;
    const tempo = spoken > room ? spoken / room : 1;
    if (tempo > MAX_TEMPO)
      unfit.push(
        `"${cue.text}": ${spoken.toFixed(2)} s for ${room.toFixed(2)} s (would need ${tempo.toFixed(2)}x)`,
      );
    lines.push({ text: cue.text, start, seconds: spoken / tempo, tempo });
    const clip = `${dir}clip-${String(i)}.wav`;
    ffmpeg([
      ...['-i', raw, '-af'],
      `aresample=${String(RATE)},${tempo > 1 ? `atempo=${tempo.toFixed(4)},` : ''}adelay=${String(Math.round(start * 1000))}:all=1`,
      ...['-ac', '1', clip],
    ]);
    clips.push(clip);
  });
  if (unfit.length) throw new Error(`audio: lines that do not fit their cue:\n${unfit.join('\n')}`);
  if (speaking.size) clips.push(...clipSound(cut, dir, clips, lines));
  const file = `${dir}voice.wav`;
  ffmpeg([
    ...clips.flatMap((c) => ['-i', c]),
    '-filter_complex',
    `${clips.map((_, i) => `[${String(i)}:a]`).join('')}amix=inputs=${String(clips.length)}:normalize=0:duration=longest,apad,atrim=0:${total.toFixed(3)},pan=stereo|c0=c0|c1=c0[a]`,
    ...['-map', '[a]', '-ar', String(RATE), file],
  ]);
  return { file, lines };
}

/**
 * The sound of each ready-made clip that has its own (scenes.ts, `clip.sound`),
 * as long as its scene, at the voice's loudness, laid at its scene's start. Each
 * is added to `lines`, so the music ducks under it as under the voice.
 */
export function clipSound(cut: Cut, dir: string, voiced: string[], lines: Spoken[]): string[] {
  // The read lines' loudness, for the clips to match.
  let level = -20;
  if (voiced.length) {
    const read = `${dir}read.wav`;
    ffmpeg([
      ...voiced.flatMap((c) => ['-i', c]),
      '-filter_complex',
      `${voiced.map((_, i) => `[${String(i)}:a]`).join('')}amix=inputs=${String(voiced.length)}:normalize=0:duration=longest[a]`,
      ...['-map', '[a]', read],
    ]);
    level = Math.min(-10, Math.max(-40, loudnessOf(read).lufs));
  }
  const out: string[] = [];
  let at = 0;
  for (const scene of scenesOf(cut)) {
    if (scene.clip?.sound) {
      const file = `${dir}clip-${scene.id}.wav`;
      ffmpeg([
        ...['-i', `${CLIPS}${scene.clip.file}`, '-vn', '-af'],
        `aresample=${String(RATE)},atrim=0:${scene.seconds.toFixed(3)},loudnorm=I=${level.toFixed(1)}:TP=-3:LRA=11,aresample=${String(RATE)},adelay=${String(Math.round(at * 1000))}:all=1`,
        ...['-ac', '1', file],
      ]);
      lines.push({
        text: scene.id,
        start: at,
        seconds: Math.min(scene.seconds, durationOf(file) - at),
        tempo: 1,
      });
      out.push(file);
    }
    at += scene.seconds;
  }
  lines.sort((a, b) => a.start - b.start);
  return out;
}

// I-vi-IV-V in C major, low and close: C, Am, F, G (Hz).
const CHORDS = [
  [130.81, 196.0, 261.63, 329.63],
  [110.0, 164.81, 220.0, 261.63],
  [87.31, 130.81, 174.61, 220.0],
  [98.0, 146.83, 196.0, 246.94],
];
const CHORD = 8; // seconds each, overlapping by
const OVERLAP = 2; // seconds of crossfade

/** The pad: sine chords, slightly detuned left and right, softened and spaced. */
function music(dir: string, total: number): string {
  const count = Math.ceil((total - OVERLAP) / (CHORD - OVERLAP)) + 1;
  const parts: string[] = [];
  for (let i = 0; i < count; i++) {
    const notes = CHORDS[i % CHORDS.length] ?? [];
    const side = (detune: number) =>
      notes
        .map(
          (f, n) => `${(n === 0 ? 0.5 : 0.35).toFixed(2)}*sin(2*PI*${(f * detune).toFixed(3)}*t)`,
        )
        .join('+');
    const file = `${dir}chord-${String(i)}.wav`;
    ffmpeg([
      ...['-f', 'lavfi', '-i'],
      `aevalsrc=0.12*(${side(1.002)})|0.12*(${side(0.998)}):s=${String(RATE)}:d=${String(CHORD)}`,
      ...[
        '-af',
        `afade=t=in:d=${String(OVERLAP)},afade=t=out:st=${String(CHORD - OVERLAP)}:d=${String(OVERLAP)}`,
      ],
      file,
    ]);
    parts.push(file);
  }
  const graph: string[] = [];
  let last = '[0:a]';
  for (let i = 1; i < parts.length; i++) {
    const out = `[m${String(i)}]`;
    graph.push(`${last}[${String(i)}:a]acrossfade=d=${String(OVERLAP)}:c1=tri:c2=tri${out}`);
    last = out;
  }
  const file = `${dir}music.wav`;
  ffmpeg([
    ...parts.flatMap((p) => ['-i', p]),
    '-filter_complex',
    `${graph.join(';')};${last}lowpass=f=1400,aecho=0.8:0.7:120|180:0.25|0.18,atrim=0:${total.toFixed(3)},afade=t=in:d=1,afade=t=out:st=${(total - 2).toFixed(3)}:d=2[a]`,
    ...['-map', '[a]', '-ar', String(RATE), '-ac', '2', file],
  ]);
  return file;
}

/** A gain in dB for the music at time t: ducked while a line is spoken. */
function duckExpression(lines: Spoken[], under: number, ducked: number): string {
  const spans = lines.map((l) => {
    const a = l.start.toFixed(3);
    const b = (l.start + l.seconds).toFixed(3);
    const r = RAMP.toFixed(3);
    return `clip((t-(${a}-${r}))/${r},0,1)*clip(((${b}+${r})-t)/${r},0,1)`;
  });
  return `pow(10,(${under.toFixed(2)}-${(ducked - under).toFixed(2)}*min(1,${spans.join('+')}))/20)`;
}

export interface Mixed {
  file: string;
  lines: Spoken[];
  voiceLufs: number;
  musicUnderVoiceDb: number;
}

/** The finished sound for a cut, as long as its video: voice over music, normalised, AAC. */
export function soundtrack(cut: Cut, total: number, outDir: string): Mixed {
  const dir = `${outDir}audio-${cut}/`;
  mkdirSync(dir, { recursive: true });
  const voice = voiceover(cut, dir, total);
  const pad = music(dir, total);
  const v = loudnessOf(voice.file).lufs;
  const m = loudnessOf(pad).lufs;
  // The music's level, in dB, between lines: MUSIC_UNDER below the voice.
  const under = v - MUSIC_UNDER - m;
  const ducked = v - MUSIC_DUCKED - m;
  const raw = `${dir}mix-raw.wav`;
  ffmpeg([
    ...['-i', voice.file, '-i', pad, '-filter_complex'],
    `[1:a]volume='${duckExpression(voice.lines, under, ducked)}':eval=frame[m];[0:a][m]amix=inputs=2:normalize=0:duration=first[a]`,
    ...['-map', '[a]', '-ar', String(RATE), raw],
  ]);
  // Two passes of loudnorm: measure, then apply linearly to the target.
  const first = spawnSync(
    'ffmpeg',
    [
      ...['-nostdin', '-nostats', '-i', raw, '-af'],
      `loudnorm=I=${String(TARGET_LUFS)}:TP=${String(TARGET_TP - HEADROOM)}:LRA=11:print_format=json`,
      ...['-f', 'null', '-'],
    ],
    { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
  ).stderr;
  const json = JSON.parse(
    first.slice(first.lastIndexOf('{'), first.lastIndexOf('}') + 1),
  ) as Record<string, string>;
  const file = `${dir}mix.m4a`;
  ffmpeg([
    ...['-i', raw, '-af'],
    `loudnorm=I=${String(TARGET_LUFS)}:TP=${String(TARGET_TP - HEADROOM)}:LRA=11:measured_I=${json.input_i ?? ''}:measured_TP=${json.input_tp ?? ''}:measured_LRA=${json.input_lra ?? ''}:measured_thresh=${json.input_thresh ?? ''}:offset=${json.target_offset ?? ''}:linear=true,aresample=${String(RATE)},atrim=0:${total.toFixed(3)}`,
    ...['-c:a', 'aac', '-profile:a', 'aac_low', '-b:a', '128k', '-ar', String(RATE), '-ac', '2'],
    file,
  ]);
  writeFileSync(
    `${dir}lines.json`,
    JSON.stringify({ voice: VOICE, lines: voice.lines, voiceLufs: v, musicLufs: m }, null, 2),
  );
  return { file, lines: voice.lines, voiceLufs: v, musicUnderVoiceDb: MUSIC_DUCKED };
}

/** The video's own streams, untouched, with the sound added: H.264 labelled level 4.1. */
export function mux(video: string, sound: string, out: string): void {
  ffmpeg([
    ...['-i', video, '-i', sound],
    ...['-map', '0:v:0', '-map', '1:a:0', '-c:v', 'copy', '-bsf:v', 'h264_metadata=level=4.1'],
    ...['-c:a', 'copy', '-shortest', '-movflags', '+faststart', out],
  ]);
}
