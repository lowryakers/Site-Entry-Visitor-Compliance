// Creates the database and its two login roles. Run once per environment with an
// administrator connection (locally, the postgres superuser; on the host, the
// platform's admin URL). Safe to re-run: it converges rather than failing.
//
//   owner    owns every table and runs migrations (MIGRATION_DATABASE_URL)
//   runtime  what the API connects as (DATABASE_URL). A member of the
//            app_runtime group, which migrations grant row access to. Never an
//            owner, never BYPASSRLS, so row-level security always applies.
import pg from 'pg';

export interface ProvisionOptions {
  adminUrl: string;
  ownerUrl: string;
  runtimeUrl: string;
  /** Drop and recreate the database. Tests only. */
  recreate?: boolean;
}

interface Login {
  user: string;
  password: string;
  database: string;
}

function parseLogin(url: string, label: string): Login {
  const u = new URL(url);
  const login = {
    user: decodeURIComponent(u.username),
    password: decodeURIComponent(u.password),
    database: decodeURIComponent(u.pathname.replace(/^\//, '')),
  };
  if (!login.user || !login.password || !login.database) {
    throw new Error(`${label} must include a user, a password and a database name`);
  }
  return login;
}

export async function provision(options: ProvisionOptions): Promise<void> {
  const owner = parseLogin(options.ownerUrl, 'MIGRATION_DATABASE_URL');
  const runtime = parseLogin(options.runtimeUrl, 'DATABASE_URL');
  if (owner.database !== runtime.database) {
    throw new Error('DATABASE_URL and MIGRATION_DATABASE_URL must name the same database');
  }
  const adminUser = decodeURIComponent(new URL(options.adminUrl).username);
  if (owner.user === adminUser || runtime.user === adminUser) {
    throw new Error('The owner and runtime roles must be separate from the administrator role');
  }
  if (owner.user === runtime.user) {
    throw new Error('The runtime role must be a different role from the owner');
  }

  const admin = new pg.Client({ connectionString: options.adminUrl });
  await admin.connect();
  const id = (s: string) => admin.escapeIdentifier(s);
  const lit = (s: string) => admin.escapeLiteral(s);
  const roleExists = async (name: string) =>
    (await admin.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [name])).rowCount === 1;

  try {
    if (!(await roleExists('app_runtime'))) {
      await admin.query('CREATE ROLE app_runtime NOLOGIN');
    }
    // Owns the few SECURITY DEFINER functions that must work before an org is
    // known (resolving a QR token). It cannot log in; nothing connects as it.
    if (!(await roleExists('app_resolver'))) {
      await admin.query('CREATE ROLE app_resolver NOLOGIN BYPASSRLS');
    }

    const ownerVerb = (await roleExists(owner.user)) ? 'ALTER' : 'CREATE';
    await admin.query(
      `${ownerVerb} ROLE ${id(owner.user)} LOGIN PASSWORD ${lit(owner.password)} NOSUPERUSER NOBYPASSRLS`,
    );

    const runtimeVerb = (await roleExists(runtime.user)) ? 'ALTER' : 'CREATE';
    await admin.query(
      `${runtimeVerb} ROLE ${id(runtime.user)} LOGIN PASSWORD ${lit(runtime.password)}
         NOSUPERUSER NOBYPASSRLS NOCREATEDB NOCREATEROLE`,
    );
    await admin.query(`GRANT app_runtime TO ${id(runtime.user)}`);
    // Lets migrations hand those functions to app_resolver. NOINHERIT: the owner
    // gains nothing from the membership unless it explicitly switches role.
    await admin.query(`GRANT app_resolver TO ${id(owner.user)} WITH INHERIT FALSE`);

    if (options.recreate) {
      await admin.query(`DROP DATABASE IF EXISTS ${id(owner.database)} WITH (FORCE)`);
    }
    const dbExists =
      (await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [owner.database]))
        .rowCount === 1;
    if (!dbExists) {
      await admin.query(`CREATE DATABASE ${id(owner.database)} OWNER ${id(owner.user)}`);
    }
    await admin.query(`REVOKE ALL ON DATABASE ${id(owner.database)} FROM PUBLIC`);
    await admin.query(`GRANT CONNECT ON DATABASE ${id(owner.database)} TO app_runtime`);
  } finally {
    await admin.end();
  }
}
