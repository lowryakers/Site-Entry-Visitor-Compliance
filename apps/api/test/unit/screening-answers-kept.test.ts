// What a sign-in keeps of a screening question (decisions 0021, 0093): the
// result "passed", never the answer. checkAnswers builds every visits.answers
// row (online, invite, kiosk; the offline paths call it too), so this walks
// every answer path through every visitor type of every pack, plus a type that
// uses every question feature, and checks each record it would store.
import { Questions, shownQuestions, type Question } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { checkAnswers } from '../../src/domain/visits.ts';
import { loadPacks } from '../../src/packs/catalog.ts';

const isScreening = (q: Question) => q.type === 'yes_no' && q.allowedAnswer !== undefined;

/** The answers a visitor could give to each question, '' for leaving an optional one blank. */
function choices(q: Question): string[] {
  const given =
    q.type === 'text'
      ? ['an answer']
      : q.type === 'yes_no'
        ? ['yes', 'no']
        : q.options.map((o) => o.value);
  return q.required ? given : [...given, ''];
}

/** Every way through the questions: each question shown, given each possible answer. */
function everyWay(questions: Question[]): Record<string, string>[] {
  const ways: Record<string, string>[] = [];
  const walk = (answers: Record<string, string>) => {
    const next = shownQuestions(questions, answers).find((q) => !(q.key in answers));
    if (!next) {
      ways.push(answers);
      return;
    }
    for (const value of choices(next)) walk({ ...answers, [next.key]: value });
    // A cap that keeps the walk cheap and fails loudly rather than silently sampling.
    if (ways.length > 20_000) throw new Error('too many ways through the questions');
  };
  walk({});
  return ways;
}

function expectNothingKept(questions: Question[]): number {
  const byKey = new Map(questions.map((q) => [q.key, q]));
  let checked = 0;
  for (const answers of everyWay(questions)) {
    const { records } = checkAnswers(questions, answers);
    for (const record of records) {
      const q = byKey.get(record.key);
      if (!q) throw new Error(`a record for no question: ${record.key}`);
      if (isScreening(q)) {
        // Answered: only the result. Left blank (an optional one): nothing.
        expect(record).toEqual(
          answers[q.key]
            ? { key: q.key, label: q.label, answer: null, screening: 'passed' }
            : { key: q.key, label: q.label, answer: null },
        );
        checked++;
      } else {
        expect(record).not.toHaveProperty('screening');
      }
    }
  }
  return checked;
}

const yesNo = (key: string, extra: object = {}) => ({
  key,
  type: 'yes_no',
  label: { en: key },
  ...extra,
});
const screening = (key: string, allowedAnswer: 'yes' | 'no', extra: object = {}) =>
  yesNo(key, { allowedAnswer, blockedMessage: { en: 'Please see reception.' }, ...extra });

describe('a visit keeps a screening question as "passed", never the answer', () => {
  it('for every way through every visitor type of every pack', () => {
    let checked = 0;
    for (const pack of loadPacks().values()) {
      for (const type of pack.visitorTypes) {
        // As a site gets them (src/packs/apply.ts): without the pack's `essential`.
        const questions = type.questions.map(({ essential: _, ...q }) => q);
        checked += expectNothingKept(Questions.parse(questions));
      }
    }
    // The packs do have screening questions: the walk reached them.
    expect(checked).toBeGreaterThan(0);
  });

  it('for a site’s own questions: conditional, optional, either allowed answer, after a choice', () => {
    const questions = Questions.parse([
      {
        key: 'role',
        type: 'choice',
        label: { en: 'Role' },
        options: [
          { value: 'driver', label: { en: 'Driver' } },
          { value: 'crew', label: { en: 'Crew' } },
        ],
      },
      screening('ill', 'no'),
      screening('trained', 'yes', { showIf: { question: 'role', equals: 'crew' } }),
      yesNo('tools'),
      screening('tools_checked', 'yes', { showIf: { question: 'tools', equals: 'yes' } }),
      screening('optional_check', 'no', { required: false }),
      { key: 'note', type: 'text', label: { en: 'Note' }, required: false },
    ]);
    expect(expectNothingKept(questions)).toBeGreaterThan(0);
  });
});
