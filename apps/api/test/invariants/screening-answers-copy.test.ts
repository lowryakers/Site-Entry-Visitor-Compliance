// INVARIANT (decision 0021): no copy says Entrisa keeps answers. A screening
// answer is kept as "passed", never the answer; the site's other questions'
// answers are in the visit record (decision 0093), but a sentence about the
// records ("Every visit in these dates, with answers, ...") reads as if the
// screening answers were kept too, so the records are described without them.
//
// A sentence fails when it names answers ("answers", "respuestas") and the
// records (visits, the packet, the PDF or CSV, exports, the log, the auditor,
// keeping or storing) and says neither "never", "not", "no", "without" nor
// their Spanish. So the privacy wording ("Screening answers are never
// shown"), a bare heading over the other questions' answers ("Answers",
// "Respuestas", accurate under 0093) and the visitor answering a question
// ("Anyone who answers yes is stopped") all pass.
//
// Covers every catalog in the web app's i18n folder, the PDF and CSV labels,
// every { en, es } pair exported from the API source, and the video's spoken
// lines and headlines, each found by walking, so a string added later is
// checked without anyone extending this file.
import { readdirSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { EXPORT_LABELS } from '../../src/exports/labels.ts';
import { SCENES } from '../../../web/video/scenes.ts';

const ANSWERS = /\b(answers|respuestas)\b/i;
const RECORDS =
  /\b(visits?|visitas?|packets?|paquetes?|pdf|csv|spreadsheets?|hojas?|export\w*|exporta\w*|records?|registros?|logs?|auditors?|auditor(es|ía)?|kept|keeps?|stored?|stores|saved|guarda\w*|conserva\w*|almacena\w*)\b/i;
const NOT = /\b(never|not|no|without|nor|nunca|ni|sin|jamás)\b|n['’]t\b/i;

/** Reviewed: sentences that match but do not say Entrisa keeps answers. */
const REVIEWED: Record<string, string> = {
  // The free printable health form (decision 0053): the paper sheet
  // records the answers, not Entrisa; the next sentence says Entrisa keeps
  // only that the visitor passed.
  'site/tools/text.ts TOOLS_TEXT.healthRule':
    'This form records a visitor’s answers to the questions above, and nothing more.',
};

/** The sentences of a string that say answers are kept. */
function keptAnswers(text: string): string[] {
  return text
    .replace(/<[^>]+>/g, ' ')
    .split(/(?<=[.!?:;])\s+/)
    .filter((s) => ANSWERS.test(s) && RECORDS.test(s) && !NOT.test(s));
}

describe('no copy says Entrisa keeps answers (decision 0021)', () => {
  it('knows a sentence that keeps answers from one that does not', () => {
    // The line decision 0021 ruled out (December 27, 2026), in both languages.
    expect(
      keptAnswers(
        'Every visit in these dates, with answers, signatures and the exact wording signed.',
      ),
    ).toHaveLength(1);
    expect(
      keptAnswers(
        'Todas las visitas en estas fechas, con respuestas, firmas y el texto exacto firmado.',
      ),
    ).toHaveLength(1);
    expect(keptAnswers('The PDF has each visit and its answers.')).toHaveLength(1);
    // What the records say now, the privacy wording, the headings over the
    // other questions' answers, and a visitor answering.
    for (const ok of [
      'Every visit in these dates, with signatures and the exact wording signed.',
      'Todas las visitas en estas fechas, con las firmas y el texto exacto firmado.',
      'A short sample of what the packet lists for each visit. Screening answers are never shown in the demo.',
      'A count of check-ins stopped at the door. The answers given are never kept.',
      'Cuántas entradas se detuvieron en la puerta. Las respuestas dadas nunca se guardan.',
      'Answers',
      'Respuestas',
      'Anyone who answers {answer} is stopped and sees: “{message}”',
    ])
      expect(keptAnswers(ok), ok).toEqual([]);
  });

  it('the headings over the other questions’ answers are left as they are (decision 0093)', () => {
    expect(EXPORT_LABELS.en.answers).toBe('Answers');
    expect(EXPORT_LABELS.es.answers).toBe('Respuestas');
    expect(EXPORT_LABELS.en['csv.answers']).toBe('Answers');
    expect(EXPORT_LABELS.es['csv.answers']).toBe('Respuestas');
  });

  it('every web catalog, the export labels and the video', async () => {
    const strings: [string, string][] = [];
    const dir = fileURLToPath(new URL('../../../web/src/i18n/', import.meta.url));
    const catalogs = readdirSync(dir).filter((f) => /^[\w-]+\.ts$/.test(f));
    expect(catalogs).toEqual(expect.arrayContaining(['staff-en.ts', 'staff-es.ts', 'demo-en.ts']));
    for (const file of catalogs) {
      const mod = (await import(join(dir, file))) as Record<string, unknown>;
      for (const [name, value] of Object.entries(mod))
        if (value && typeof value === 'object')
          for (const [key, text] of Object.entries(value as Record<string, unknown>))
            if (typeof text === 'string') strings.push([`${file} ${name}.${key}`, text]);
    }
    for (const language of ['en', 'es'] as const)
      for (const [key, text] of Object.entries(EXPORT_LABELS[language]))
        strings.push([`exports/labels.ts ${language}.${key}`, text]);
    for (const scene of SCENES) {
      for (const language of ['en', 'es'] as const)
        for (const line of scene.voice[language]) strings.push([`video ${scene.id}`, line]);
      for (const shot of scene.shots)
        if ('headline' in shot) strings.push([`video ${scene.id}`, shot.headline]);
    }
    expect(strings.length).toBeGreaterThan(1000);
    expect(
      strings.flatMap(([where, text]) => keptAnswers(text).map((s) => `${where}: ${s}`)),
    ).toEqual([]);
  });

  it('every { en, es } pair exported from the API source', async () => {
    const src = fileURLToPath(new URL('../../src/', import.meta.url));
    const files = readdirSync(src, { recursive: true, encoding: 'utf8' })
      // main.ts starts the server: the one module with work to do on import.
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.d.ts') && f !== 'main.ts')
      .sort();
    const bad: string[] = [];
    let pairs = 0;
    const seen = new WeakSet<object>();
    const walk = (v: unknown, path: string) => {
      if (!v || typeof v !== 'object' || seen.has(v)) return;
      seen.add(v);
      const o = v as Record<string, unknown>;
      if (typeof o.en === 'string' && typeof o.es === 'string') {
        pairs++;
        for (const s of [...keptAnswers(o.en), ...keptAnswers(o.es)])
          if (REVIEWED[path] !== s) bad.push(`${path}: ${s}`);
        return;
      }
      for (const [k, child] of Object.entries(o)) walk(child, `${path}.${k}`);
    };
    for (const file of files) {
      const mod = (await import(join(src, file))) as Record<string, unknown>;
      for (const [name, value] of Object.entries(mod))
        walk(value, `${relative(src, join(src, file))} ${name}`);
    }
    expect(pairs).toBeGreaterThan(500);
    expect(bad).toEqual([]);
  }, 60_000);
});
