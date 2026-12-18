-- Forward only, like every migration here.
--
-- Sign-in with no signal on a kiosk tablet (decision 0090). Each sign-in a
-- tablet finishes has an id the tablet made. With signal it is sent with the
-- id; with none, or no answer in time, the tablet keeps it and sends it later.
-- Either way the id makes it one visit (or one refusal), however many times
-- it arrives. A kept one is stored when it arrives (signed_in_at is the
-- server's time), with the tablet's own clock beside it, so the record shows
-- both. A visit never changes after insert (guard_visit_update), so these are
-- written once, with the rest of the row.

ALTER TABLE visits
  ADD COLUMN client_id uuid,
  -- A kept sign-in only: the tablet's clock when the visitor finished, and when it sent it.
  ADD COLUMN offline_recorded_at timestamptz,
  ADD COLUMN offline_sent_at timestamptz,
  -- The site's safety video was not watched, and why (decision 0089): only
  -- 'offline', a kiosk with no signal that could not play it. Set at insert.
  ADD COLUMN video_not_watched text CHECK (video_not_watched = 'offline'),
  ADD CONSTRAINT visits_offline_times CHECK (
    (offline_recorded_at IS NULL) = (offline_sent_at IS NULL)
    AND (offline_recorded_at IS NULL OR client_id IS NOT NULL)
  ),
  ADD CONSTRAINT visits_video_offline CHECK (video_not_watched IS NULL OR offline_recorded_at IS NOT NULL);

-- One sign-in, one visit, however many times the tablet sends it.
CREATE UNIQUE INDEX visits_client ON visits (org_id, client_id) WHERE client_id IS NOT NULL;

-- A refusal is an audit entry, as it always was, with no answer. Sent twice,
-- it is still one entry.
CREATE UNIQUE INDEX audit_log_blocked_client ON audit_log (org_id, (data ->> 'clientId'))
  WHERE action = 'visit.blocked' AND data ? 'clientId';
