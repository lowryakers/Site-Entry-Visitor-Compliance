import { parseConfig, ServerConfig } from './config.ts';
import { createDatabase } from './db/database.ts';
import { buildServer } from './server.ts';

const config = parseConfig(ServerConfig);
const db = createDatabase(config.DATABASE_URL);
const app = await buildServer({ db, logLevel: config.LOG_LEVEL, trustProxy: config.TRUST_PROXY });

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
