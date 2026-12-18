-- "Visitor sign-in by Entrisa" (decisions 0055 and 0097): how many times a day
-- the link was followed, from the check-in or from the pass. Counts and nothing
-- else: no IP address, user agent, cookie, referrer, visitor, visit or site.
-- It belongs to no customer, so it lives with Entrisa's own growth data
-- (decision 0023), not in `public`. Read by SQL in dev and staging; no screen.
CREATE TABLE growth.site_link_clicks (
  place text NOT NULL CHECK (place IN ('check-in', 'visitor-pass')),
  day date NOT NULL,
  count int NOT NULL DEFAULT 0 CHECK (count >= 0),
  PRIMARY KEY (place, day)
);

-- Add to a day's count and read it; never delete one.
GRANT SELECT, INSERT, UPDATE ON growth.site_link_clicks TO app_runtime;
