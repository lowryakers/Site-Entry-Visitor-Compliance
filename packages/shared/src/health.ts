import { z } from 'zod';

// What the host and the synthetic monitor see. Coarse on purpose: the exact
// cause of a failure goes to the server log, not to the public.
export const HealthResponse = z.object({
  status: z.enum(['ok', 'unavailable']),
  database: z.enum(['ok', 'unreachable', 'not_migrated']),
});
export type HealthResponse = z.infer<typeof HealthResponse>;
