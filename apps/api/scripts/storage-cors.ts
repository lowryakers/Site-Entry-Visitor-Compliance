// Sets the bucket's CORS rules so browsers on the app's own origin can PUT
// files straight to it (decision 0058). Idempotent. Run by the release step
// (best effort, 5 seconds) and by hand: pnpm --filter @app/api storage:cors
// Prints the origins and the outcome; never a credential.
import { parseConfig, s3Settings, ServerConfig } from '../src/config.ts';
import { applyBucketCors, corsOrigins } from '../src/storage/cors.ts';

const config = parseConfig(ServerConfig);
const settings = s3Settings(config);
if (!settings) {
  console.log('storage:cors: no bucket configured (S3_* unset): nothing to do');
} else {
  const result = await applyBucketCors(
    settings,
    corsOrigins(config.PUBLIC_URL, config.CORS_EXTRA_ORIGINS),
  );
  console.log(
    result.ok
      ? `storage:cors: set for ${result.origins.join(', ')}`
      : `storage:cors: WARNING not set (${result.code ?? 'error'}); browser uploads may be refused until it is`,
  );
  if (!result.ok) process.exitCode = 1;
}
