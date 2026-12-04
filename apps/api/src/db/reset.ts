// Drop, recreate and migrate a local or CI database. Never production: refuses
// unless the host is local, and refuses outright with NODE_ENV=production.
import { migrate } from './migrate.ts';
import { provision } from './provision.ts';

export interface ResetOptions {
  adminUrl: string;
  ownerUrl: string;
  runtimeUrl: string;
}

export async function resetLocalDatabase(options: ResetOptions): Promise<string[]> {
  if (process.env.NODE_ENV === 'production') {
    throw new Error('Refusing to reset a database with NODE_ENV=production');
  }
  const host = new URL(options.ownerUrl).hostname;
  if (!['localhost', '127.0.0.1'].includes(host)) {
    throw new Error(`Refusing to reset a database on ${host}; only local databases are reset`);
  }
  await provision({ ...options, recreate: true });
  return migrate(options.ownerUrl);
}
