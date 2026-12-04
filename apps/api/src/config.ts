// Every setting the app reads, validated once at start-up. A missing or malformed
// value stops the process with a message naming it, instead of surfacing later
// as an odd failure deep inside a request.
import { z } from 'zod';

const postgresUrl = z
  .string()
  .refine((v) => /^postgres(ql)?:\/\//.test(v), 'must be a postgres:// connection URL');

export const ServerConfig = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().default('0.0.0.0'),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  /** The runtime role. Row-level security applies to everything it does. */
  DATABASE_URL: postgresUrl,
});
export type ServerConfig = z.infer<typeof ServerConfig>;

export const MigrationConfig = z.object({
  /** The owner role. Used only to run migrations. */
  MIGRATION_DATABASE_URL: postgresUrl,
});

export const ProvisionConfig = MigrationConfig.extend({
  DATABASE_URL: postgresUrl,
  /** An administrator connection, used only to create roles and the database. */
  DATABASE_ADMIN_URL: postgresUrl,
});

export function parseConfig<T extends z.ZodType>(
  schema: T,
  env: NodeJS.ProcessEnv = process.env,
): z.infer<T> {
  const result = schema.safeParse(env);
  if (!result.success) {
    throw new Error(`Invalid configuration:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}
