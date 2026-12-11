-- Forward only, like every migration here. To undo it, a later migration would drop the three columns; no code before this one reads them.
-- A document staff add to a visit after sign-in (decision 0045): a visitor
-- sends the certificate of insurance later, and an owner or admin attaches it.
-- It is a new link, never an edit: the row written at sign-in stays exactly as
-- it was, so what was on file when the person came in is always shown.
--
-- Adding columns rewrites no row, so the append-only trigger is untouched;
-- existing links are 'sign_in'.
ALTER TABLE visit_documents
  ADD COLUMN source text NOT NULL DEFAULT 'sign_in'
    CHECK (source IN ('sign_in', 'staff_later')),
  ADD COLUMN added_by uuid,
  ADD COLUMN added_at timestamptz,
  -- Who added it, at the same site (the composite tenant key).
  ADD FOREIGN KEY (org_id, added_by) REFERENCES users (org_id, id),
  -- A late link says who added it and when; a sign-in link says neither.
  ADD CHECK (
    (source = 'staff_later' AND added_by IS NOT NULL AND added_at IS NOT NULL)
    OR (source = 'sign_in' AND added_by IS NULL AND added_at IS NULL)
  );
