// "Download everything now" (decision 0069): the site's whole kept history,
// split into the fewest ranges the export routes accept (a year at most each,
// ExportQuery), so every file is made by the same code, under the same roles
// and audit log, as an export from the visit log.
import type { ExportHistory } from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';

const DAY = 86_400_000;
/** Days in one range after its first: 364, so a range is 365 calendar days, inside ExportQuery's year. */
export const RANGE_SPAN_DAYS = 364;

const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/**
 * From `first` to `today` (calendar days, YYYY-MM-DD), newest first: each range
 * a year at most, ending the day before the next one starts. Empty when
 * `first` is null (nothing recorded).
 */
export function historyRanges(first: string | null, today: string): ExportHistory['ranges'] {
  if (first === null) return [];
  const start = Date.parse(first);
  const ranges: ExportHistory['ranges'] = [];
  // A record dated after today (a file said to cover next month, say) is still in the newest range.
  let to = Math.max(Date.parse(today), start);
  while (to >= start) {
    const from = Math.max(start, to - RANGE_SPAN_DAYS * DAY);
    ranges.push({ from: iso(from), to: iso(to) });
    to = from - DAY;
  }
  return ranges;
}

/**
 * The first day the site has a record of: its first visit (the day it began at
 * its location, as exports count days), the earliest day a previous-system
 * file covers (decision 0060), or the earliest a paper sheet covers (decision
 * 0087). Up to today at the site. Records past the site's
 * retention period are already gone (decision 0021), so this is all there is.
 */
export async function exportHistory(tx: TenantTx): Promise<ExportHistory> {
  const visits = await tx
    .selectFrom('visits as v')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .select(sql<string | null>`min((v.signed_in_at AT TIME ZONE l.timezone)::date)::text`.as('day'))
    .executeTakeFirst();
  const files = await tx
    .selectFrom('previous_records')
    .where('deleted_at', 'is', null)
    .select([
      sql<string | null>`min(covered_from)::text`.as('day'),
      sql<string>`count(*)::int`.as('n'),
    ])
    .executeTakeFirst();
  // Paper sheets (decision 0087): a day kept only on paper is still a day of
  // the site's records.
  const paper = await tx
    .selectFrom('paper_sheets')
    .select(sql<string | null>`min(covered_from)::text`.as('day'))
    .executeTakeFirst();
  const today = await tx
    .selectFrom('locations')
    .select(sql<string | null>`max((now() AT TIME ZONE timezone)::date)::text`.as('day'))
    .executeTakeFirst();
  const todayDay = today?.day ?? new Date().toISOString().slice(0, 10);
  const days = [visits?.day, files?.day, paper?.day].filter(
    (d): d is string => typeof d === 'string',
  );
  // Files that cover no dates are in every packet; with nothing else, one range of today.
  const first = days.sort()[0] ?? (Number(files?.n ?? 0) > 0 ? todayDay : null);
  return { ranges: historyRanges(first, todayDay) };
}
