// Lead follow-up contracts (decision 0023), apart from accounts.ts so the two
// change independently.
import { z } from 'zod';

/** What the sign-up form needs to know about lead follow-up. */
export const LeadsConfig = z.object({ phoneCapture: z.boolean() });
export type LeadsConfig = z.infer<typeof LeadsConfig>;
