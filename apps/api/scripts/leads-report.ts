// What lead follow-up did (decision 0023): one line per event from the
// append-only record, newest first. Addresses are masked; a lead whose
// personal data has been deleted shows as "(deleted)".
//   pnpm --filter @app/api leads:report            the last 30 days
//   pnpm --filter @app/api leads:report -- --days 7
import { z } from 'zod';
import { parseConfig } from '../src/config.ts';
import { createDatabase } from '../src/db/database.ts';

const config = parseConfig(z.object({ DATABASE_URL: z.string().min(1) }));
const daysArg = process.argv.indexOf('--days');
const days = daysArg > 0 ? Number(process.argv[daysArg + 1]) : 30;
if (!Number.isInteger(days) || days < 1) throw new Error('--days takes a whole number of days');

/** a***@example.com: enough to recognise, not enough to copy. */
export const maskEmail = (email: string | null): string => {
  if (!email) return '(deleted)';
  const [local = '', domain = ''] = email.split('@');
  return `${local.slice(0, 1)}***@${domain}`;
};

const db = createDatabase(config.DATABASE_URL, { max: 1 });
try {
  const rows = await db
    .selectFrom('growth.lead_events as e')
    .leftJoin('growth.leads as l', 'l.id', 'e.lead_id')
    .select(['e.at', 'e.type', 'e.touch', 'e.channel', 'e.meta', 'e.dry_run', 'l.email'])
    .where('e.at', '>', new Date(Date.now() - days * 86_400_000))
    .orderBy('e.at', 'desc')
    .execute();
  console.table(
    rows.map((r) => ({
      at: r.at.toISOString().replace('T', ' ').slice(0, 16),
      lead: maskEmail(r.email),
      touch: r.touch ?? '',
      event: r.type,
      channel: r.channel ?? '',
      reason: (r.meta as { reason?: string } | null)?.reason ?? '',
      dryRun: r.dry_run ? 'yes' : '',
    })),
  );
  console.log(`${String(rows.length)} event(s) in the last ${String(days)} day(s).`);
} finally {
  await db.destroy();
}
