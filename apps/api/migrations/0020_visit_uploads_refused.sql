-- Forward only, like every migration here. To undo it, a later migration would
-- drop the column; no code before this one reads it.
--
-- A document the visitor had but the site could not store, because the site's
-- daily upload limit was reached (decision 0048). The visit goes ahead without
-- it and staff see which kinds were refused, to check them in person or add
-- them later (decision 0045). Set once, at sign-in.
ALTER TABLE visits
  ADD COLUMN uploads_refused text[] NOT NULL DEFAULT '{}'
    CHECK (uploads_refused <@ ARRAY['insurance']::text[]);
