-- Screening answers stored before 0011 become "passed", this time for real
-- (decision 0021: a screening answer can be health information and is never
-- kept; docs/screening-scrub.md).
--
-- 0011 ran the same rewrite, but as the owner role with no tenant set, and
-- row-level security is FORCED on every tenant table (0001): the owner saw no
-- visits and no visitor types, and the UPDATE changed zero rows. This repeats
-- it with RLS lifted on the two tables it reads, for this transaction only,
-- and forced again before it commits.
--
-- It changes exactly what 0011 meant to: in a visit's answers, an element whose
-- key is a screening question (yes/no with a required answer) of the visit's
-- visitor type loses `answer` and `answerLabel` and gets
-- {"answer": null, "screening": "passed"}. Every other element, and every
-- other column, is left as it is. A visit is touched only if one of its
-- screening elements is not already in that form, so a second run, or a visit
-- the API stored after 0011 (already "passed"), changes nothing.
--
-- The visit guard allows only sign-out changes; this rewrite is the reviewed
-- exception, as it was in 0011.

ALTER TABLE visits NO FORCE ROW LEVEL SECURITY;
ALTER TABLE visitor_types NO FORCE ROW LEVEL SECURITY;
ALTER TABLE visits DISABLE TRIGGER visits_guard;

WITH screening AS (
  SELECT t.id AS visitor_type_id, q ->> 'key' AS key
    FROM visitor_types t, jsonb_array_elements(t.questions) q
   WHERE q ->> 'type' = 'yes_no' AND q ? 'allowedAnswer'
)
UPDATE visits v
   SET answers = (
     SELECT jsonb_agg(
              CASE WHEN s.key IS NOT NULL
                   THEN (a - 'answer' - 'answerLabel') || '{"answer": null, "screening": "passed"}'::jsonb
                   ELSE a END
              ORDER BY ord)
       FROM jsonb_array_elements(v.answers) WITH ORDINALITY AS e(a, ord)
       LEFT JOIN screening s
         ON s.visitor_type_id = v.visitor_type_id AND s.key = a ->> 'key')
 WHERE EXISTS (
   SELECT 1
     FROM jsonb_array_elements(v.answers) a
     JOIN screening s ON s.visitor_type_id = v.visitor_type_id AND s.key = a ->> 'key'
    WHERE a -> 'answer' IS DISTINCT FROM 'null'::jsonb
       OR a ->> 'screening' IS DISTINCT FROM 'passed'
       OR a ? 'answerLabel');

ALTER TABLE visits ENABLE TRIGGER visits_guard;
ALTER TABLE visitor_types FORCE ROW LEVEL SECURITY;
ALTER TABLE visits FORCE ROW LEVEL SECURITY;
