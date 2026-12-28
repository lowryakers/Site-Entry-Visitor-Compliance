-- Forward only, like every migration here.
--
-- A resend never makes a second record (decision 0126). When an answer is
-- lost, the page sends the same request again with the same id it made for
-- it. The id makes it one paper sheet, or one booking, however many times it
-- arrives, and the server answers each resend with the record it already has.
-- Both columns are written once, with the rest of the row; no existing row
-- changes.

-- ── Paper sheets ────────────────────────────────────────────────────────────
-- A sheet is sealed and append-only (decision 0087, 0050), so a duplicate
-- could never be removed. The id the page made when the file was picked.
-- Sheets added before this have none.
ALTER TABLE paper_sheets ADD COLUMN client_id uuid;
CREATE UNIQUE INDEX paper_sheets_client ON paper_sheets (org_id, client_id)
  WHERE client_id IS NOT NULL;

-- ── Bookings ────────────────────────────────────────────────────────────────
-- Only the hash of the booking page's resend key, as for the booking's own
-- tokens (0019): the key is what lets a resend show the links again.
ALTER TABLE bookings ADD COLUMN resend_key_hash text
  CHECK (resend_key_hash ~ '^[0-9a-f]{64}$');
CREATE UNIQUE INDEX bookings_resend_key ON bookings (org_id, resend_key_hash)
  WHERE resend_key_hash IS NOT NULL;
