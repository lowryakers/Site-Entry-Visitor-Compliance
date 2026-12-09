// The audit packet's count line agrees in number: "1 visit", never "1 visits".
import { describe, expect, it } from 'vitest';
import { countsText, translator } from '../../src/exports/labels.ts';

describe('the count line', () => {
  it.each([
    ['en', 1, 1, '1 visit · 1 signature'],
    ['en', 2, 0, '2 visits · 0 signatures'],
    ['en', 0, 3, '0 visits · 3 signatures'],
    ['es', 1, 1, '1 visita · 1 firma'],
    ['es', 2, 0, '2 visitas · 0 firmas'],
    ['es', 0, 3, '0 visitas · 3 firmas'],
  ] as const)('%s: %i visits, %i signatures', (language, visits, signatures, text) => {
    expect(countsText(translator(language), language, visits, signatures)).toBe(text);
  });
});
