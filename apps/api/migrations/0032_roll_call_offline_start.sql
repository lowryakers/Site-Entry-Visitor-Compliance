-- A roll call started on a phone with no signal (decision 0071). The phone makes
-- the roll call's id and start time and sends them when signal returns, so the
-- id must be safe to receive twice, and two wardens who each started one while
-- offline must end up on one list (one roll call at a time per site, 0018).
--
-- A start that arrives while another roll call is running joins into whichever
-- began earlier. The other row stays, as the record that this warden started
-- one too and when, with merged_into pointing at the roll call it joined. It
-- carries no people (they move to the one it joined) and is never open: it is
-- not listed as a roll call of its own.
--
-- Deleting the roll call it joined (the retention purge) deletes it too: it
-- has no people of its own.
ALTER TABLE roll_calls
  ADD COLUMN merged_into uuid,
  ADD CHECK (merged_into IS NULL OR merged_into <> id),
  ADD FOREIGN KEY (org_id, merged_into) REFERENCES roll_calls (org_id, id)
    ON DELETE CASCADE;
CREATE INDEX roll_calls_merged_into ON roll_calls (org_id, merged_into)
  WHERE merged_into IS NOT NULL;

-- One open roll call per site, counting only the ones that are lists of their own.
DROP INDEX roll_calls_one_open;
CREATE UNIQUE INDEX roll_calls_one_open ON roll_calls (org_id)
  WHERE finished_at IS NULL AND merged_into IS NULL;
