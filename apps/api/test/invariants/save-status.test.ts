// INVARIANT (decision 0086): the staff app says "Saving…" and "Saved" only through the
// pending-saves tracker (apps/web/src/staff/pending-saves.ts), so a save the
// leave warning cannot see can never be shown as Saved, and a save shown as
// Saving… always holds the warning. Every staff string whose English begins
// with "Saved" or "Saving" (found by value, so a key added later is covered)
// is named only in staff/parts.tsx, whose SaveRow and SaveStatus take a
// SaveState; a SaveState is made only by useSave, which counts the save in the
// tracker. A component that wants a Saved line has to go through it.
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { staffEn } from '../../../web/src/i18n/staff-en.ts';

const web = fileURLToPath(new URL('../../../web/src/', import.meta.url));
const STATUS_COMPONENTS = 'staff/parts.tsx';
const TRACKER = 'staff/pending-saves.ts';

/**
 * Saved lines that are not a Setup save, each with why. Keep this short: an
 * entry here is a Saved the leave warning does not hold.
 */
const OUTSIDE_THE_TRACKER: Record<string, string> = {
  // A visit's late document: the upload engine's own phase, "saved" only once
  // the server has confirmed the file (ui/upload-engine.ts), with its progress bar.
  'documents.upload.saved': 'upload status, set by the upload engine after the server confirms',
};

const sources = readdirSync(web, { recursive: true, encoding: 'utf8' })
  .filter((f) => /\.tsx?$/.test(f) && !f.startsWith('i18n/'))
  .sort()
  .map((f) => ({ file: f.replaceAll('\\', '/'), text: readFileSync(join(web, f), 'utf8') }));

/** The source without its comments, which may quote "Saved" freely. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');

const statusKeys = Object.entries(staffEn)
  // A status, not a sentence about saving ("Saving again makes a new secret").
  .filter(([, english]) => /^(Saved|Saving…)(?![ \w])/.test(english))
  .map(([key]) => key)
  .filter((key) => !(key in OUTSIDE_THE_TRACKER));

describe('Saving… and Saved go through the pending-saves tracker', () => {
  it('finds the Saved and Saving strings it guards', () => {
    // Setup's Saved, the settings' and field labels' Saved, and Saving….
    expect(statusKeys).toEqual(
      expect.arrayContaining([
        'setup.saved',
        'setup.saving',
        'settings.saved',
        'fieldLabels.saved',
      ]),
    );
    for (const key of Object.keys(OUTSIDE_THE_TRACKER)) expect(staffEn).toHaveProperty(key);
  });

  it('only the status components name a Saved or Saving string', () => {
    const named = sources.flatMap(({ file, text }) =>
      statusKeys
        .filter((key) => text.includes(`'${key}'`) || text.includes(`"${key}"`))
        .map((key) => `${file}: ${key}`),
    );
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((n) => !n.startsWith(`${STATUS_COMPONENTS}:`))).toEqual([]);
  });

  it('the status components show them only for a tracked save', () => {
    const parts = sources.find((s) => s.file === STATUS_COMPONENTS)?.text ?? '';
    expect(parts).toMatch(/import type \{ SaveState \} from '\.\/pending-saves\.ts'/);
    // Each component that says Saving… reads it from the SaveState it is given.
    const components = parts.split(/^export function /m).slice(1);
    const sayingIt = components.filter((c) => c.includes("'setup.saving'"));
    expect(sayingIt.length).toBeGreaterThan(0);
    for (const c of sayingIt) expect(c).toMatch(/save: SaveState;/);
  });

  it('nothing but useSave makes a SaveState, and no screen writes "Saved" itself', () => {
    const bad = sources.flatMap(({ file, text }) => [
      ...(file !== TRACKER && /as SaveState\b|:\s*SaveState\s*=/.test(text)
        ? [`${file}: makes its own SaveState`]
        : []),
      ...(/['"`>]\s*(Saved|Saving)\b/.test(code(text))
        ? [`${file}: writes Saved or Saving itself`]
        : []),
    ]);
    expect(bad).toEqual([]);
  });

  it('useSave counts every save it runs in the tracker', () => {
    const tracker = sources.find((s) => s.file === TRACKER)?.text ?? '';
    const useSave = tracker.slice(tracker.indexOf('export function useSave'));
    expect(useSave).toMatch(/await trackSave\(work\)/);
  });
});
