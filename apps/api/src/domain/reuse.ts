// Returning visitors do not re-sign an agreement they already signed
// (decision 0035). The rule that makes it safe: a phone vouches only for what
// it signed itself. Reuse needs all of
//  a) a QR poster, never a kiosk (checked here, from the entry point itself);
//  b) a returning token this server gave that phone at an earlier sign-in;
//  c) an email, resolving to the token's own person;
//  d) a signature made in a visit signed in with that same token.
// Anything else covers nothing, and every failure looks the same.
import type { AgreementReuse, CoveredAgreement } from '@app/shared';
import { REUSE_MAX_MONTHS, reuseMonths } from '@app/shared/reuse';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import type { EntryContext } from '../http/entry-auth.ts';
import { hashToken, newToken } from './tokens.ts';

/** A current revision, with the rule its agreement has now. */
export interface ReusableRevision {
  revisionId: string;
  requireSignature: boolean;
  reuse: AgreementReuse;
  reuseMonths: number | null;
}

/** An earlier signature that covers this visit. */
export interface Cover {
  revisionId: string;
  signatureId: string;
  signedAt: Date;
  signedOn: string;
  rule: Exclude<AgreementReuse, 'every_visit'>;
  months: number | null;
}

export const isReusable = (r: { requireSignature: boolean; reuse: AgreementReuse }) =>
  r.requireSignature && r.reuse !== 'every_visit';

/** Whether visitors arrive here on a shared tablet. Read from the entry point, never from the phone. */
export async function isKiosk(tx: TenantTx, entry: EntryContext): Promise<boolean> {
  const point = await tx
    .selectFrom('entry_points')
    .select('kind')
    .where('id', '=', entry.entryPointId)
    .executeTakeFirstOrThrow();
  return point.kind === 'kiosk';
}

/** The person an email belongs to at this site, without creating one. */
async function personByEmail(tx: TenantTx, email: string): Promise<string | null> {
  const person = await tx
    .selectFrom('people')
    .select('id')
    .where(sql<boolean>`lower(email) = lower(${email})`)
    .executeTakeFirst();
  return person?.id ?? null;
}

/**
 * The token this phone presented, if it holds for this email at this entry
 * point: rules a) to c). Null otherwise, for whatever reason.
 */
export async function vouchingToken(
  tx: TenantTx,
  entry: EntryContext,
  token: string | undefined,
  email: string | undefined,
): Promise<{ id: string; personId: string } | null> {
  if (!token || !email) return null;
  if (await isKiosk(tx, entry)) return null;
  const personId = await personByEmail(tx, email);
  if (!personId) return null;
  const row = await tx
    .selectFrom('returning_tokens')
    .select(['id', 'person_id'])
    .where('token_hash', '=', hashToken(token))
    .where('person_id', '=', personId)
    .executeTakeFirst();
  return row ? { id: row.id, personId: row.person_id } : null;
}

/**
 * Which of these revisions a token's own earlier signatures still cover: rule
 * d), within each agreement's window, counted from the latest real signature
 * of that revision on that phone. Evaluated now, with the rule as it is now.
 */
export async function coverFor(
  tx: TenantTx,
  entry: EntryContext,
  tokenId: string,
  revisions: ReusableRevision[],
): Promise<Map<string, Cover>> {
  const covers = new Map<string, Cover>();
  for (const r of revisions) {
    if (!isReusable(r)) continue;
    const months = reuseMonths(r.reuse, r.reuseMonths);
    if (months === null) continue;
    const signature = await tx
      .selectFrom('signatures as s')
      .innerJoin('visits as v', 'v.id', 's.visit_id')
      .innerJoin('locations as l', 'l.id', 'v.location_id')
      .where('v.returning_token_id', '=', tokenId)
      .where('s.agreement_revision_id', '=', r.revisionId)
      .where(
        sql<boolean>`s.signed_at > now() - make_interval(months => ${Math.min(months, REUSE_MAX_MONTHS)})`,
      )
      .select([
        's.id',
        's.signed_at',
        sql<string>`to_char((s.signed_at AT TIME ZONE l.timezone)::date, 'YYYY-MM-DD')`.as(
          'signed_on',
        ),
      ])
      .orderBy('s.signed_at', 'desc')
      .executeTakeFirst();
    if (!signature) continue;
    covers.set(r.revisionId, {
      revisionId: r.revisionId,
      signatureId: signature.id,
      signedAt: signature.signed_at,
      signedOn: signature.signed_on,
      rule: r.reuse as Cover['rule'],
      months: r.reuse === 'months' ? r.reuseMonths : null,
    });
  }
  return covers;
}

/** For the phone, before it shows the agreements: what it need not ask. */
export function coveredList(covers: Map<string, Cover>): CoveredAgreement[] {
  return [...covers.values()].map((c) => ({ revisionId: c.revisionId, signedOn: c.signedOn }));
}

/**
 * The token a sign-in is recorded with: the one presented, if it holds for
 * this person, or a new one, shown once. None for a kiosk or without an email.
 */
export async function tokenForVisit(
  tx: TenantTx,
  entry: EntryContext,
  personId: string,
  presented: { id: string; personId: string } | null,
  email: string | undefined,
): Promise<{ id: string; issued?: string } | null> {
  if (!email || (await isKiosk(tx, entry))) return null;
  if (presented && presented.personId === personId) return { id: presented.id };
  const token = newToken();
  const row = await tx
    .insertInto('returning_tokens')
    .values({ org_id: entry.orgId, person_id: personId, token_hash: hashToken(token) })
    .returning('id')
    .executeTakeFirstOrThrow();
  return { id: row.id, issued: token };
}
