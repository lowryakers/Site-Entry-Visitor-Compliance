// "Tell another plant manager" on On site, once a site is set up (decision
// 0098). The server decides whether it shows; the page learns yes (with the
// site's referral link) or no.
import { z } from 'zod';

export const SharePromptState = z.discriminatedUnion('show', [
  z.object({ show: z.literal(false) }),
  z.object({ show: z.literal(true), link: z.url({ protocol: /^https?$/ }) }),
]);
export type SharePromptState = z.infer<typeof SharePromptState>;

/** How the link was passed on. Entrisa sends nothing and learns no recipient. */
export const ShareChannel = z.enum(['email', 'linkedin', 'copy']);
export type ShareChannel = z.infer<typeof ShareChannel>;

/** "Not now", or a click on one of the three ways to share. */
export const SharePromptAnswer = z.discriminatedUnion('action', [
  z.object({ action: z.literal('dismissed') }),
  z.object({ action: z.literal('shared'), channel: ShareChannel }),
]);
export type SharePromptAnswer = z.infer<typeof SharePromptAnswer>;
