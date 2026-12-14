// Reads queued email directly, as a superuser (no RLS), without sending it:
// tests find their sign-in links here instead of running the dispatcher,
// which would claim and clear other tests' email.
import pg from 'pg';
import { TEST_DB } from './env.ts';

// Made on first use, so a file with its own database (isolated.ts) reads its own.
let made: pg.Pool | null = null;
const pool = () => {
  if (!made) {
    const url = new URL(TEST_DB.adminUrl);
    url.pathname = `/${TEST_DB.database}`;
    made = new pg.Pool({ connectionString: url.toString(), max: 2 });
  }
  return made;
};

export interface Queued {
  template: string;
  language: string;
  data: { link?: string; organizationName?: string; name?: string } & Record<string, unknown>;
}

export async function emailsTo(address: string): Promise<Queued[]> {
  const { rows } = await pool().query<Queued>(
    'SELECT template, language, data FROM outbound_emails WHERE to_address = $1 ORDER BY created_at',
    [address],
  );
  return rows;
}

/** The token in the newest sign-in link sent to this address. */
export async function latestLinkToken(address: string): Promise<string> {
  const link = (await emailsTo(address)).at(-1)?.data.link;
  if (!link) throw new Error(`no sign-in link queued for ${address}`);
  const token = new URL(link).pathname.split('/').at(-1);
  if (!token) throw new Error(`malformed link ${link}`);
  return token;
}

export const closeOutbox = async () => {
  await made?.end();
  made = null;
};
