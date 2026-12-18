-- The owner's testimonial prompt (decision 0097) keeps its answers next to the
-- G2 ask's, in the same one-row-per-organization table (migration 0029). The
-- columns hold only what hiding and ending the prompt need: how many times it
-- was put off, until when it is hidden, and when it was sent. The rating, the
-- quote and the feedback are never stored here: they go to the company's inbox
-- as an email (outbound_emails, like cancel feedback).
--
-- Forward only. To undo it, a later migration would drop the three columns.

ALTER TABLE review_asks
  ADD COLUMN testimonial_dismissals int NOT NULL DEFAULT 0
    CHECK (testimonial_dismissals BETWEEN 0 AND 2),
  ADD COLUMN testimonial_hidden_until timestamptz,
  ADD COLUMN testimonial_sent_at timestamptz;
