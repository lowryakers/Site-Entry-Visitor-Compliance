// Silent caps on AI reading, per location and per feature (decision 0108):
// a day and a calendar month, both in the site's own time zone. A reading over
// a cap is never sent: the person enters the details themselves, exactly as
// without AI, and nothing tells them a cap exists. The row recorded says
// "capped" for our own reporting.
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';

/** The AI features (decision 0108). Each has its own caps and its own rows in ai_usage. */
export const AI_FEATURE_NAMES = ['coi_reading', 'paper_sheet_reading'] as const;
export type AiFeature = (typeof AI_FEATURE_NAMES)[number];

export interface AiCap {
  day: number;
  month: number;
}
export type AiCaps = Record<AiFeature, AiCap>;

/**
 * The defaults, overridable by AI_COI_PER_DAY, AI_COI_PER_MONTH,
 * AI_PAPER_SHEET_PER_DAY and AI_PAPER_SHEET_PER_MONTH.
 */
export const AI_CAP_DEFAULTS: AiCaps = {
  coi_reading: { day: 50, month: 500 },
  paper_sheet_reading: { day: 20, month: 200 },
};

/**
 * Readings sent (read or failed; capped rows are not sent) for this location
 * and feature since the start of the site's day and calendar month at `now`.
 * RLS keeps it to the caller's organization.
 */
export async function readingsSoFar(
  tx: TenantTx,
  locationId: string,
  feature: AiFeature,
  now: Date,
): Promise<{ today: number; month: number }> {
  const at = now.toISOString();
  const { rows } = await sql<{ today: number; month: number }>`
    SELECT count(*) FILTER (
             WHERE u.created_at >= (date_trunc('day', ${at}::timestamptz AT TIME ZONE l.timezone) AT TIME ZONE l.timezone)
           )::int AS today,
           count(*)::int AS month
      FROM ai_usage u
      JOIN locations l ON l.org_id = u.org_id AND l.id = u.location_id
     WHERE u.location_id = ${locationId}
       AND u.feature = ${feature}
       AND u.outcome <> 'capped'
       AND u.created_at >= (date_trunc('month', ${at}::timestamptz AT TIME ZONE l.timezone) AT TIME ZONE l.timezone)
       AND u.created_at <= ${at}::timestamptz`.execute(tx);
  return { today: rows[0]?.today ?? 0, month: rows[0]?.month ?? 0 };
}

/** Whether one more reading fits under both caps. */
export function underCap(cap: AiCap, so: { today: number; month: number }): boolean {
  return so.today < cap.day && so.month < cap.month;
}
