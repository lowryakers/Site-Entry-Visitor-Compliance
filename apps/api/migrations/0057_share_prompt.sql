-- "Tell another plant manager" on On site (decision 0100): when an owner or
-- admin chose "Not now". Once set, the prompt never shows again for the
-- organization. A preference, not evidence: each answer is also in the audit
-- log (share_prompt.dismissed, share_prompt.shared).
--
-- On referral_codes (decision 0098): the prompt carries that code's link, and
-- its row is made before the prompt can show. No new table.
--
-- Forward only. To undo it, a later migration would drop the column.

ALTER TABLE referral_codes ADD COLUMN share_prompt_dismissed_at timestamptz;
