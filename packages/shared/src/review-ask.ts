// The owner's in-app request for a G2 review (decision 0064). The server
// decides whether to show it; the page only ever learns yes (with the link) or no.
import { z } from 'zod';
import { ATTRIBUTION_MAX, FEEDBACK_MAX, QUOTE_MAX } from './testimonial.ts';

export const ReviewAskState = z.discriminatedUnion('show', [
  z.object({ show: z.literal(false) }),
  z.object({ show: z.literal(true), url: z.url({ protocol: /^https$/ }) }),
]);
export type ReviewAskState = z.infer<typeof ReviewAskState>;

/** What the owner did: "Not now", or "Leave a review". */
export const ReviewAskAnswer = z.object({ action: z.enum(['dismissed', 'clicked']) });
export type ReviewAskAnswer = z.infer<typeof ReviewAskAnswer>;

// ── The testimonial prompt (decision 0097) ──

/** Whether to show it, with the owner's name and the site's name to pre-fill. */
export const TestimonialAskState = z.discriminatedUnion('show', [
  z.object({ show: z.literal(false) }),
  z.object({ show: z.literal(true), name: z.string(), company: z.string() }),
]);
export type TestimonialAskState = z.infer<typeof TestimonialAskState>;

/** Optional text: trimmed, and empty counts as not given. */
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === '' ? undefined : v))
    .optional();

/**
 * "Not now" (or Escape), or a send. A positive rating may carry a quote, who
 * said it and whether it may be published; any other rating carries private
 * feedback and nothing about publishing. Unknown fields are refused.
 */
export const TestimonialAnswer = z.union([
  z.strictObject({ action: z.literal('dismissed') }),
  z.strictObject({
    action: z.literal('sent'),
    rating: z.literal('good'),
    quote: optionalText(QUOTE_MAX),
    name: optionalText(ATTRIBUTION_MAX),
    title: optionalText(ATTRIBUTION_MAX),
    company: optionalText(ATTRIBUTION_MAX),
    okToPublish: z.boolean(),
  }),
  z.strictObject({
    action: z.literal('sent'),
    rating: z.enum(['okay', 'poor']),
    feedback: optionalText(FEEDBACK_MAX),
  }),
]);
export type TestimonialAnswer = z.input<typeof TestimonialAnswer>;
export type TestimonialAnswerParsed = z.output<typeof TestimonialAnswer>;
