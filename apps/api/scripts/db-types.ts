// Generates src/db/schema.gen.ts from the migrated database, so query types come
// from the real schema rather than a hand-kept copy.
//   pnpm db:types            regenerate
//   pnpm db:types --verify   fail if the committed file is out of date (CI)
import { execFileSync } from 'node:child_process';
import { MigrationConfig, parseConfig } from '../src/config.ts';

const config = parseConfig(MigrationConfig);
const verify = process.argv.includes('--verify');

execFileSync(
  'kysely-codegen',
  [
    '--dialect',
    'postgres',
    '--url',
    config.MIGRATION_DATABASE_URL,
    '--default-schema',
    'public',
    '--include-pattern',
    '{public,growth,storage}.*',
    '--out-file',
    'src/db/schema.gen.ts',
    ...(verify ? ['--verify'] : []),
  ],
  { stdio: 'inherit' },
);
