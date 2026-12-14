// "Download everything now" (decision 0072): for any history, the ranges are
// each accepted by the export routes as they are (ExportQuery), touch end to
// end with no gap or overlap, and together run from the first day to today.
import { ExportQuery } from '@app/shared';
import { describe, expect, it } from 'vitest';
import { historyRanges } from '../../src/exports/history.ts';

const DAY = 86_400_000;
const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);

describe('historyRanges', () => {
  it('nothing recorded: no ranges', () => {
    expect(historyRanges(null, '2026-12-14')).toEqual([]);
  });

  it('a short history is one range, a year and a day is two', () => {
    expect(historyRanges('2026-03-02', '2026-12-14')).toEqual([
      { from: '2026-03-02', to: '2026-12-14' },
    ]);
    expect(historyRanges('2025-12-13', '2026-12-14')).toEqual([
      { from: '2025-12-15', to: '2026-12-14' },
      { from: '2025-12-13', to: '2025-12-14' },
    ]);
  });

  it('every length up to eight years: accepted, contiguous, complete, fewest', () => {
    const today = Date.parse('2026-12-14');
    for (let span = 0; span <= 8 * 366; span++) {
      const first = day(today - span * DAY);
      const ranges = historyRanges(first, day(today));
      for (const r of ranges) expect(ExportQuery.safeParse({ ...r }).success, first).toBe(true);
      expect(ranges[0]?.to).toBe(day(today));
      expect(ranges.at(-1)?.from).toBe(first);
      for (let i = 1; i < ranges.length; i++)
        expect(Date.parse(ranges[i - 1]?.from ?? '') - Date.parse(ranges[i]?.to ?? '')).toBe(DAY);
      expect(ranges).toHaveLength(Math.ceil((span + 1) / 365));
    }
  });

  it('a first day after today (a file said to cover next month) is still one range', () => {
    expect(historyRanges('2027-01-10', '2026-12-14')).toEqual([
      { from: '2027-01-10', to: '2027-01-10' },
    ]);
  });
});
