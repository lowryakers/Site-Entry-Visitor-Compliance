// Auditor links and the records seal (decision 0078).
//
// An owner or admin shares one date range of the site's records with an
// auditor for at most 30 days. The link's token resolves to its site through
// one reviewed definer function, as a QR poster's does (decision 0005); all
// else runs under the site's row-level security. The auditor's page reads and
// checks; it changes nothing but the audit log, which records each opening.
import {
  AUDITOR_LINK_MAX_DAYS,
  AUDITOR_SEARCH_LIMIT,
  type AuditorCheck,
  type AuditorLink,
  type AuditorLinkCreated,
  type AuditorView,
  type AuditorVisits,
  type Language,
  type LocalizedText,
} from '@app/shared';
import { createHash } from 'node:crypto';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import type { TenantTx } from '../db/tenant.ts';
import { newestSeal, wordingHash } from '../exports/records.ts';
import { badRequest, notFound } from '../http/http-error.ts';
import { hashToken, newToken } from './tokens.ts';

/** Where an auditor's link opens in the web app. */
export const auditorPath = (token: string) => `/auditor/${token}`;

type Actor = { orgId: string; userId: string };

/** The site's own zone: its first location's, as the packet's (decision 0070). */
async function siteZone(tx: TenantTx): Promise<string> {
  const home = await tx
    .selectFrom('locations')
    .select('timezone')
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirst();
  return home?.timezone ?? 'UTC';
}

const today = (zone: string) =>
  new Intl.DateTimeFormat('en-CA', { timeZone: zone }).format(new Date());
const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

const linkColumns = (tx: TenantTx) =>
  tx
    .selectFrom('auditor_links as l')
    .innerJoin('users as u', 'u.id', 'l.created_by')
    .select([
      'l.id',
      sql<string>`l.from_date::text`.as('from'),
      sql<string>`l.to_date::text`.as('to'),
      'l.expires_at',
      'l.created_at',
      'u.name as created_by',
      sql<number>`(SELECT count(*)::int FROM audit_log a
                    WHERE a.action = 'auditor_link.opened' AND a.subject_type = 'auditor_link'
                      AND a.subject_id = l.id::text AND a.data ->> 'what' = 'page')`.as('opened'),
    ]);

const toLink = (r: {
  id: string;
  from: string;
  to: string;
  expires_at: Date;
  created_at: Date;
  created_by: string;
  opened: number;
}): AuditorLink => ({
  id: r.id,
  from: r.from,
  to: r.to,
  expiresAt: r.expires_at.toISOString(),
  createdAt: r.created_at.toISOString(),
  createdBy: r.created_by,
  opened: r.opened,
});

/** The links still working, newest first. */
export async function listAuditorLinks(tx: TenantTx): Promise<AuditorLink[]> {
  const rows = await linkColumns(tx)
    .where('l.revoked_at', 'is', null)
    .where('l.expires_at', '>', sql<Date>`now()`)
    .orderBy('l.created_at', 'desc')
    .orderBy('l.id')
    .execute();
  return rows.map(toLink);
}

/**
 * A new link for one range. It works through the end of `until` at the site,
 * which is today at the soonest and 30 days from today at the latest.
 */
export async function createAuditorLink(
  tx: TenantTx,
  actor: Actor,
  request: { from: string; to: string; until: string },
  publicUrl: string,
): Promise<AuditorLinkCreated> {
  const zone = await siteZone(tx);
  const now = today(zone);
  if (request.until < now) throw badRequest('The link must work until today or later');
  if (request.until > addDays(now, AUDITOR_LINK_MAX_DAYS))
    throw badRequest(`A link works ${String(AUDITOR_LINK_MAX_DAYS)} days at most`);
  const token = newToken();
  const { id } = await tx
    .insertInto('auditor_links')
    .values({
      org_id: actor.orgId,
      token_hash: hashToken(token),
      from_date: request.from,
      to_date: request.to,
      expires_at: sql<Date>`((${request.until}::date + 1)::timestamp AT TIME ZONE ${zone})`,
      created_by: actor.userId,
    })
    .returning('id')
    .executeTakeFirstOrThrow();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'auditor_link.created',
      subject_type: 'auditor_link',
      subject_id: id,
      data: JSON.stringify({ from: request.from, to: request.to, until: request.until }),
    })
    .execute();
  const row = await linkColumns(tx).where('l.id', '=', id).executeTakeFirstOrThrow();
  return {
    link: toLink(row),
    url: new URL(auditorPath(token), publicUrl).toString(),
  };
}

/** Ends a link at once. Revoking one already ended changes nothing. */
export async function revokeAuditorLink(tx: TenantTx, actor: Actor, id: string): Promise<void> {
  const revoked = await tx
    .updateTable('auditor_links')
    .set({ revoked_at: sql<Date>`now()`, revoked_by: actor.userId })
    .where('id', '=', id)
    .where('revoked_at', 'is', null)
    .returning('id')
    .executeTakeFirst();
  if (!revoked) {
    const exists = await tx
      .selectFrom('auditor_links')
      .select('id')
      .where('id', '=', id)
      .executeTakeFirst();
    if (!exists) throw notFound();
    return;
  }
  await tx
    .insertInto('audit_log')
    .values({
      org_id: actor.orgId,
      actor_type: 'user',
      actor_id: actor.userId,
      action: 'auditor_link.revoked',
      subject_type: 'auditor_link',
      subject_id: id,
    })
    .execute();
}

// ── The auditor's side ──────────────────────────────────────────────────────

const TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/**
 * The site and link a token opens: only a live link (not revoked, not past its
 * end). Anything else is the same 404 as an address that does not exist.
 */
export async function resolveAuditorLink(
  db: Database,
  token: string,
): Promise<{ orgId: string; linkId: string }> {
  if (!TOKEN.test(token)) throw notFound();
  const { rows } = await sql<{ org_id: string; link_id: string }>`
    SELECT * FROM app.resolve_auditor_link(${hashToken(token)})`.execute(db);
  const row = rows[0];
  if (!row) throw notFound();
  return { orgId: row.org_id, linkId: row.link_id };
}

export interface OpenLink {
  id: string;
  from: string;
  to: string;
  expiresAt: Date;
  createdBy: string;
}

export async function openLink(tx: TenantTx, linkId: string): Promise<OpenLink> {
  const l = await linkColumns(tx).where('l.id', '=', linkId).executeTakeFirstOrThrow();
  return { id: l.id, from: l.from, to: l.to, expiresAt: l.expires_at, createdBy: l.created_by };
}

/** Each opening is an audit entry: which link, and what was opened. Never who or from where. */
export async function recordOpening(
  tx: TenantTx,
  orgId: string,
  linkId: string,
  what: 'page' | 'packet' | 'check',
): Promise<void> {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: orgId,
      actor_type: 'auditor',
      actor_id: linkId,
      action: 'auditor_link.opened',
      subject_type: 'auditor_link',
      subject_id: linkId,
      data: JSON.stringify({ what }),
    })
    .execute();
}

export async function auditorView(tx: TenantTx, link: OpenLink): Promise<AuditorView> {
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  return {
    organizationName: org.name,
    from: link.from,
    to: link.to,
    expiresAt: link.expiresAt.toISOString(),
    timezone: await siteZone(tx),
    seal: await newestSeal(tx),
  };
}

/** A visit's day is the day it began at its own location (as the packet's). */
const visitDay = sql<string>`((v.signed_in_at AT TIME ZONE l.timezone)::date)`;

/** Visits in the link's range, by name or company. Never an answer to a question. */
export async function auditorSearch(
  tx: TenantTx,
  link: OpenLink,
  q: string,
): Promise<AuditorVisits> {
  let query = tx
    .selectFrom('visits as v')
    .innerJoin('people as p', 'p.id', 'v.person_id')
    .innerJoin('visitor_types as t', 't.id', 'v.visitor_type_id')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .where(visitDay, '>=', sql<string>`${link.from}::date`)
    .where(visitDay, '<=', sql<string>`${link.to}::date`)
    .select([
      'v.id',
      'p.first_name',
      'p.last_name',
      'p.company',
      't.name as type_name',
      'l.name as location_name',
      'v.signed_in_at',
      'v.signed_out_at',
      sql<number>`(SELECT count(*)::int FROM signatures s WHERE s.visit_id = v.id)`.as(
        'signatures',
      ),
    ]);
  const term = q.trim();
  if (term) {
    const like = `%${term.replace(/[\\%_]/g, (c) => `\\${c}`)}%`;
    query = query.where(
      sql<boolean>`((p.first_name || ' ' || p.last_name) ILIKE ${like} OR p.company ILIKE ${like})`,
    );
  }
  const rows = await query
    .orderBy('v.signed_in_at', 'desc')
    .orderBy('v.id')
    .limit(AUDITOR_SEARCH_LIMIT + 1)
    .execute();
  return {
    more: rows.length > AUDITOR_SEARCH_LIMIT,
    visits: rows.slice(0, AUDITOR_SEARCH_LIMIT).map((r) => ({
      id: r.id,
      visitorName: `${r.first_name} ${r.last_name}`,
      company: r.company,
      visitorTypeName: r.type_name as LocalizedText,
      locationName: r.location_name,
      signedInAt: r.signed_in_at.toISOString(),
      signedOutAt: r.signed_out_at?.toISOString() ?? null,
      signatures: r.signatures,
    })),
  };
}

/** A seal's own hash, as app.seal_hash makes it: computed here independently of the database. */
export const sealHash = (
  previous: string | null,
  day: string,
  zone: string,
  rows: number,
  digest: string,
): string =>
  createHash('sha256')
    .update(`${previous ?? ''}:${day}:${zone}:${String(rows)}:${digest}`, 'utf8')
    .digest('hex');

/**
 * Every sealed day in the range: each day's evidence is recomputed from the
 * records as they are now, and the chain of seals with it. A day before the
 * site's record period (decision 0021) may have lost rows to the purge by
 * design: its stored digest is used, so only the chain through it is checked.
 */
export async function verifySeals(
  tx: TenantTx,
  range: { from: string; to: string },
): Promise<AuditorCheck['seals']> {
  const zone = await siteZone(tx);
  const org = await tx
    .selectFrom('organizations')
    .select('retention_years')
    .executeTakeFirstOrThrow();
  const now = today(zone);
  // A month's room past the period: a late document can outlive its visit's day.
  const [y, m, d] = now.split('-').map(Number) as [number, number, number];
  const periodStart = addDays(
    new Date(Date.UTC(y - org.retention_years, m - 1, d)).toISOString().slice(0, 10),
    31,
  );
  const { rows } = await sql<{
    day: string;
    timezone: string;
    evidence_rows: number;
    digest: string;
    previous_hash: string | null;
    hash: string;
    previous_day: string | null;
    previous_actual: string | null;
    now_digest: string;
    now_rows: number;
  }>`
    SELECT s.day::text AS day, s.timezone, s.evidence_rows, s.digest, s.previous_hash, s.hash,
           p.day::text AS previous_day, p.hash AS previous_actual,
           e.digest AS now_digest, e.evidence_rows AS now_rows
      FROM record_seals s
      LEFT JOIN record_seals p ON p.id = s.previous_seal_id
      CROSS JOIN LATERAL app.evidence_digest(s.org_id, s.day, s.timezone) e
     WHERE s.day BETWEEN ${range.from}::date AND ${range.to}::date
     ORDER BY s.day`.execute(tx);
  // The chain is worked out again from the records as they are now, from the
  // seal before the range: a changed row breaks its day's seal and every seal
  // after it, the newest (the one emailed and printed) included.
  const broken: string[] = [];
  let pastPeriod = 0;
  let previous: string | null | undefined;
  for (const s of rows) {
    const past = s.day < periodStart;
    if (past) pastPeriod++;
    const digest = past ? s.digest : s.now_digest;
    const count = past ? s.evidence_rows : s.now_rows;
    const again = sealHash(
      previous === undefined ? s.previous_hash : previous,
      s.day,
      s.timezone,
      count,
      digest,
    );
    const linked =
      s.previous_hash === s.previous_actual &&
      (s.previous_day === null || s.previous_day === addDays(s.day, -1));
    if (again !== s.hash || !linked) broken.push(s.day);
    previous = again;
  }
  const last = range.to < now ? range.to : now;
  let days = 0;
  for (let d = range.from; d <= last; d = addDays(d, 1)) days++;
  return { checked: rows.length, broken, unsealed: Math.max(0, days - rows.length), pastPeriod };
}

/**
 * Every wording signed in the range, and every earlier one a visit in the range
 * relied on (decision 0035), recomputed from the words kept and compared with
 * the fingerprint each signature carries.
 */
export async function verifyWordings(
  tx: TenantTx,
  range: { from: string; to: string },
): Promise<AuditorCheck['wordings']> {
  const inRange = tx
    .selectFrom('visits as v')
    .innerJoin('locations as l', 'l.id', 'v.location_id')
    .where(visitDay, '>=', sql<string>`${range.from}::date`)
    .where(visitDay, '<=', sql<string>`${range.to}::date`)
    .select('v.id');
  const rows = await tx
    .selectFrom('signatures as s')
    .innerJoin('agreement_revisions as r', 'r.id', 's.agreement_revision_id')
    .where((eb) =>
      eb.or([
        eb('s.visit_id', 'in', inRange),
        eb(
          's.id',
          'in',
          eb
            .selectFrom('signature_reuses as c')
            .where('c.visit_id', 'in', inRange)
            .select('c.signature_id'),
        ),
      ]),
    )
    .groupBy(['s.agreement_revision_id', 's.language', 's.content_sha256', 'r.revision'])
    .select([
      's.agreement_revision_id',
      's.language',
      's.content_sha256',
      'r.revision',
      sql`min(r.title::text)::jsonb`.as('title'),
      sql`min(r.body::text)::jsonb`.as('body'),
      sql<number>`count(*)::int`.as('n'),
    ])
    .execute();
  const byWording = new Map<string, AuditorCheck['wordings'][number]>();
  for (const r of rows) {
    const language = r.language as Language;
    const title = (r.title as Record<string, string>)[language] ?? '';
    const body = (r.body as Record<string, string>)[language] ?? '';
    const fingerprint = wordingHash(title, body);
    const key = `${r.agreement_revision_id}:${language}`;
    const w = byWording.get(key) ?? {
      title,
      revision: r.revision,
      language,
      fingerprint,
      signatures: 0,
      matches: true,
    };
    w.signatures += r.n;
    w.matches &&= r.content_sha256 === fingerprint;
    byWording.set(key, w);
  }
  return [...byWording.values()].sort(
    (a, b) =>
      (a.title < b.title ? -1 : a.title > b.title ? 1 : 0) ||
      a.revision - b.revision ||
      (a.language < b.language ? -1 : a.language > b.language ? 1 : 0),
  );
}

export async function auditorCheck(tx: TenantTx, link: OpenLink): Promise<AuditorCheck> {
  const wordings = await verifyWordings(tx, link);
  const seals = await verifySeals(tx, link);
  return {
    wordings,
    seals,
    ok: wordings.every((w) => w.matches) && seals.broken.length === 0,
  };
}

/**
 * One site's seals for the seven days from `weekStart` (YYYY-MM-DD), oldest
 * first: what the owners' weekly email lists (decision 0078, PR-P). A day not
 * sealed yet is simply absent. Reads through app.seals_for_week, which a
 * definer function building the email can call with the site's id instead.
 */
export async function sealsForWeek(
  tx: TenantTx,
  orgId: string,
  weekStart: string,
): Promise<{ day: string; hash: string }[]> {
  const { rows } = await sql<{ day: string; hash: string }>`
    SELECT day::text AS day, hash FROM app.seals_for_week(${orgId}::uuid, ${weekStart}::date)`.execute(
    tx,
  );
  return rows;
}
