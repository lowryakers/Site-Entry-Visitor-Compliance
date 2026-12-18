// "Request a feature" (decision 0101): one box in the staff app, emailed to
// Entrisa. Plain values with no validation library, so the web app can show
// the limit; the request schema is FeatureRequest in staff.ts.

/** The most a request may hold, in characters, after trimming. */
export const FEATURE_REQUEST_MAX = 2000;
/** The page it was sent from (path and hash), as Help sends it. */
export const FEATURE_REQUEST_PAGE_MAX = 500;
