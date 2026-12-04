import { packContent, Questions, shownQuestions, type Pack } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { loadPacks } from '../../src/packs/catalog.ts';

const yesNo = (key: string, extra: object = {}) => ({
  key,
  type: 'yes_no',
  label: { en: key },
  ...extra,
});

describe('conditional question rules', () => {
  it('accept a condition on an earlier question with a possible answer', () => {
    expect(
      Questions.safeParse([yesNo('a'), yesNo('b', { showIf: { question: 'a', equals: 'yes' } })])
        .success,
    ).toBe(true);
  });

  it('refuse a condition on a later question, an unknown question, or an impossible answer', () => {
    expect(
      Questions.safeParse([yesNo('b', { showIf: { question: 'a', equals: 'yes' } }), yesNo('a')])
        .success,
    ).toBe(false);
    expect(
      Questions.safeParse([yesNo('b', { showIf: { question: 'zzz', equals: 'yes' } })]).success,
    ).toBe(false);
    expect(
      Questions.safeParse([yesNo('a'), yesNo('b', { showIf: { question: 'a', equals: 'maybe' } })])
        .success,
    ).toBe(false);
    const text = { key: 't', type: 'text', label: { en: 't' } };
    expect(
      Questions.safeParse([text, yesNo('b', { showIf: { question: 't', equals: 'yes' } })]).success,
    ).toBe(false);
  });

  it('do not ask a question whose condition depends on a question that was not asked', () => {
    const qs = [
      { key: 'a' },
      { key: 'b', showIf: { question: 'a', equals: 'yes' } },
      { key: 'c', showIf: { question: 'b', equals: 'yes' } },
    ];
    expect(shownQuestions(qs, { a: 'no', b: 'yes' }).map((q) => q.key)).toEqual(['a']);
    expect(shownQuestions(qs, { a: 'yes', b: 'yes' }).map((q) => q.key)).toEqual(['a', 'b', 'c']);
  });
});

describe('lean setups', () => {
  it('keep only essential questions and agreements, for every pack that has one', () => {
    for (const pack of loadPacks().values()) {
      const lean: Pack = packContent(pack, 'lean');
      for (const t of lean.visitorTypes) {
        expect(
          t.questions.every((q) => q.essential),
          `${pack.id}.${t.key}`,
        ).toBe(true);
        for (const key of t.agreements) {
          expect(
            lean.agreements.find((a) => a.key === key)?.essential,
            `${pack.id}.${t.key}.${key}`,
          ).toBe(true);
        }
      }
    }
  });
});
