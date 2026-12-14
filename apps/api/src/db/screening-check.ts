// A read-only count of visits that still hold a screening answer (decision
// 0021 says only "passed" is kept; docs/screening-scrub.md). Prints counts and
// timestamps only: it never selects an answer, a name, an id or anything a
// visitor wrote. Everything runs in one READ ONLY transaction, rolled back.
import type pg from 'pg';
import { BYPASS_MESSAGE } from './restore-check.ts';

export type ScreeningCheckStatus = 'PASS' | 'FAIL' | 'INFO';
export interface ScreeningCheckLine {
  status: ScreeningCheckStatus;
  text: string;
}
export interface ScreeningCheckResult {
  lines: ScreeningCheckLine[];
  /** True when no visit holds a screening answer. False when one does, or the check could not run. */
  ok: boolean;
  /** Visits still holding a screening answer; null when refused. */
  stored: number | null;
  /** Visits from before 0011 answering a question no longer on their visitor type; null when refused. */
  unmatched: number | null;
}

/**
 * The screening questions (yes/no with a required answer) of each visitor
 * type, and each visit's answer elements matched to them that are not in the
 * stored form {"answer": null, "screening": "passed"}. The same match 0011
 * and 0031 rewrite.
 */
const STORED_SCREENING = `
  WITH screening AS (
    SELECT t.id AS visitor_type_id, q ->> 'key' AS key
      FROM public.visitor_types t, jsonb_array_elements(t.questions) q
     WHERE q ->> 'type' = 'yes_no' AND q ? 'allowedAnswer'
  )
  SELECT v.id AS visit_id, v.signed_in_at
    FROM public.visits v,
         jsonb_array_elements(v.answers) a
    JOIN screening s ON s.key = a ->> 'key'
   WHERE s.visitor_type_id = v.visitor_type_id
     AND (a -> 'answer' IS DISTINCT FROM 'null'::jsonb
          OR a ->> 'screening' IS DISTINCT FROM 'passed'
          OR a ? 'answerLabel')`;

/**
 * Visits signed in before 0011's code (no questions fingerprint) with an answer
 * to a question that is no longer on the visitor type: edited away or removed,
 * so the key match cannot tell whether it was a screening question. Counted
 * for a person to decide; never changed by 0031.
 */
const UNMATCHED_OLD = `
  SELECT v.id AS visit_id, v.signed_in_at
    FROM public.visits v
    JOIN public.visitor_types t ON t.id = v.visitor_type_id,
         jsonb_array_elements(v.answers) a
   WHERE v.questions_sha256 IS NULL
     AND jsonb_typeof(a -> 'answer') IS DISTINCT FROM 'null'
     AND a -> 'answer' IS NOT NULL
     AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements(t.questions) q
                      WHERE q ->> 'key' = a ->> 'key')`;

const iso = (value: Date | null): string => (value ? value.toISOString() : 'none');

interface Summary {
  visits: string;
  elements: string;
  first: Date | null;
  last: Date | null;
}

const summarize = (inner: string) => `
  SELECT count(DISTINCT visit_id)::text AS visits, count(*)::text AS elements,
         min(signed_in_at) AS first, max(signed_in_at) AS last
    FROM (${inner}) x`;

export async function runScreeningCheck(client: pg.Client): Promise<ScreeningCheckResult> {
  const lines: ScreeningCheckLine[] = [];
  const add = (status: ScreeningCheckStatus, text: string) => lines.push({ status, text });

  await client.query('BEGIN READ ONLY');
  try {
    // Under FORCE row-level security an ordinary login reads every table as
    // empty, which would print a reassuring 0. Refuse instead.
    const role = await client.query<{ bypass: boolean | null }>(
      'SELECT rolsuper OR rolbypassrls AS bypass FROM pg_roles WHERE rolname = current_user',
    );
    if (role.rows[0]?.bypass !== true) {
      add('FAIL', BYPASS_MESSAGE);
      return { lines, ok: false, stored: null, unmatched: null };
    }

    const db = await client.query<{ name: string }>('SELECT current_database() AS name');
    add('INFO', `database ${db.rows[0]?.name ?? '?'}`);

    const applied = await client.query<{ name: string; applied_at: Date }>(
      `SELECT name, applied_at FROM meta.schema_migrations
        WHERE name LIKE '0011\\_%' OR name LIKE '%\\_screening\\_scrub.sql' ORDER BY name`,
    );
    const migration0011 = applied.rows.find((r) => r.name.startsWith('0011_'));
    const scrub = applied.rows.find((r) => r.name.endsWith('_screening_scrub.sql'));
    add('INFO', `0011 applied at ${iso(migration0011?.applied_at ?? null)}`);
    add('INFO', `screening scrub ${scrub ? `applied at ${iso(scrub.applied_at)}` : 'not applied'}`);

    const totals = await client.query<{
      visits: string;
      before_0011: string;
      first: Date | null;
      last: Date | null;
    }>(
      `SELECT count(*)::text AS visits,
              count(*) FILTER (WHERE signed_in_at < $1)::text AS before_0011,
              min(signed_in_at) AS first, max(signed_in_at) AS last
         FROM public.visits`,
      [migration0011?.applied_at ?? new Date(0)],
    );
    const t = totals.rows[0];
    add(
      'INFO',
      `visits: ${t?.visits ?? '0'} (${t?.before_0011 ?? '0'} signed in before 0011 was applied), ${iso(t?.first ?? null)} to ${iso(t?.last ?? null)}`,
    );

    const stored = (await client.query<Summary>(summarize(STORED_SCREENING))).rows[0];
    const storedVisits = Number(stored?.visits ?? 0);
    add(
      storedVisits === 0 ? 'PASS' : 'FAIL',
      `visits still holding a screening answer: ${String(storedVisits)} (${stored?.elements ?? '0'} answers), signed in ${iso(stored?.first ?? null)} to ${iso(stored?.last ?? null)}`,
    );

    const unmatched = (await client.query<Summary>(summarize(UNMATCHED_OLD))).rows[0];
    add(
      'INFO',
      `visits from before 0011 with an answer to a question no longer on its visitor type (decide by hand): ${unmatched?.visits ?? '0'} (${unmatched?.elements ?? '0'} answers), signed in ${iso(unmatched?.first ?? null)} to ${iso(unmatched?.last ?? null)}`,
    );

    return {
      lines,
      ok: storedVisits === 0,
      stored: storedVisits,
      unmatched: Number(unmatched?.visits ?? 0),
    };
  } finally {
    await client.query('ROLLBACK');
  }
}
