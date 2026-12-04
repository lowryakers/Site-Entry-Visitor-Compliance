import { parseConfig, ServerConfig } from './config.ts';
import { createDatabase } from './db/database.ts';
import { logTransport, postmarkTransport } from './email/transport.ts';
import { startJobs, type Jobs } from './jobs.ts';
import { buildServer } from './server.ts';

const config = parseConfig(ServerConfig);
const db = createDatabase(config.DATABASE_URL);

// The server is built before the background jobs exist; email queued by a
// request is handed to them through this, once they start.
const sendQueuedEmail = { now: (): void => undefined };
const app = await buildServer({
  db,
  logLevel: config.LOG_LEVEL,
  trustProxy: config.TRUST_PROXY,
  publicUrl: config.PUBLIC_URL,
  allowDraftPacks: config.ALLOW_DRAFT_PACKS,
  onEmailQueued: () => {
    sendQueuedEmail.now();
  },
});

const transport =
  config.EMAIL_TRANSPORT === 'postmark' && config.POSTMARK_SERVER_TOKEN && config.EMAIL_FROM
    ? postmarkTransport({ serverToken: config.POSTMARK_SERVER_TOKEN, from: config.EMAIL_FROM })
    : logTransport(app.log);
const jobs: Jobs = startJobs(db, transport, app.log);
sendQueuedEmail.now = jobs.kickEmail;

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'shutting down');
  jobs.stop();
  await app.close();
  await db.destroy();
  process.exit(0);
};
process.once('SIGTERM', () => void shutdown('SIGTERM'));
process.once('SIGINT', () => void shutdown('SIGINT'));

await app.listen({ host: config.HOST, port: config.PORT });
