// The owner's testimonial prompt (decision 0103). Plain values with no
// validation library, so the web app can read them; the request schema is
// TestimonialAnswer in review-ask.ts.

/** Step 1's three plain choices, in the order shown. "good" is the positive one. */
export const TESTIMONIAL_RATINGS = ['good', 'okay', 'poor'] as const;
export type TestimonialRating = (typeof TESTIMONIAL_RATINGS)[number];

/** The quote is one sentence; the private feedback can run longer. */
export const QUOTE_MAX = 300;
export const FEEDBACK_MAX = 1000;
/** Name, title and company. */
export const ATTRIBUTION_MAX = 120;
