// The owner's in-app request for a G2 review (decision 0064). The server
// decides whether to show it; the page only ever learns yes (with the link) or no.
import { z } from 'zod';

export const ReviewAskState = z.discriminatedUnion('show', [
  z.object({ show: z.literal(false) }),
  z.object({ show: z.literal(true), url: z.url({ protocol: /^https$/ }) }),
]);
export type ReviewAskState = z.infer<typeof ReviewAskState>;

/** What the owner did: "Not now", or "Leave a review". */
export const ReviewAskAnswer = z.object({ action: z.enum(['dismissed', 'clicked']) });
export type ReviewAskAnswer = z.infer<typeof ReviewAskAnswer>;
