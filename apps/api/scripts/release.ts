// Runs before every deploy (railway.json preDeployCommand).
//  - With DATABASE_ADMIN_URL set (the first deploy only), creates the database
//    and its two roles. Remove that variable afterwards: the app never needs
//    administrator access to run.
//  - Until Dec 31, 2026, prints the read-only screening count (PR #98) before
//    migrations. It never fails the deploy.
//  - Always applies pending migrations, as the owner role.
import { MigrationConfig, parseConfig, ProvisionConfig } from '../src/config.ts';
import { provision } from '../src/db/provision.ts';
import { releaseDatabase } from '../src/db/release-screening.ts';
import { s3Settings, ServerConfig } from '../src/config.ts';
import { applyBucketCors, corsOrigins } from '../src/storage/cors.ts';

if (process.env.DATABASE_ADMIN_URL) {
  const config = parseConfig(ProvisionConfig);
  await provision({
    adminUrl: config.DATABASE_ADMIN_URL,
    ownerUrl: config.MIGRATION_DATABASE_URL,
    runtimeUrl: config.DATABASE_URL,
  });
  console.log('Database and roles provisioned. Remove DATABASE_ADMIN_URL now that this is done.');
}
const config = parseConfig(MigrationConfig);
const applied = await releaseDatabase({
  url: config.MIGRATION_DATABASE_URL,
  log: (m) => {
    console.log(m);
  },
});
console.log(
  applied.length ? `${applied.length} migration(s) applied.` : 'Database schema is up to date.',
);

// The file bucket's CORS rules (decision 0058), best effort: 5 seconds at most,
// and a failure is a warning in the deploy log, never a failed deploy.
try {
  const server = ServerConfig.safeParse(process.env);
  const settings = server.success ? s3Settings(server.data) : null;
  if (server.success && settings) {
    const result = await applyBucketCors(
      settings,
      corsOrigins(server.data.PUBLIC_URL, server.data.CORS_EXTRA_ORIGINS),
      5_000,
    );
    console.log(
      result.ok
        ? `Bucket CORS set for ${result.origins.join(', ')}.`
        : `WARNING: bucket CORS not set (${result.code ?? 'error'}). Run storage:cors by hand.`,
    );
  }
} catch (err) {
  console.log(`WARNING: bucket CORS not set (${(err as Error).name}). Run storage:cors by hand.`);
}
