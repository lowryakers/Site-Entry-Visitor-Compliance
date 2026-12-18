// Give a month, get a month (decision 0098). Every account has a referral link
// in Setup. A site that signs up through it and pays its first real invoice
// earns both sites one free month, as credit on their Stripe customer balance.
//
// A referral joins two customers, and each keeps its own side (0055): the
// referred site's `referrals` row, the referrer's `referred_sites` line, and
// each side's `referral_credits`. Code here opens one customer at a time with
// withTenant, by the referrer id the referred site's row carries (as the
// webhook opens a site by the id in Stripe's metadata). Sign-up finds a code's
// site through app.referrer_for_code, and the jobs loop finds due work through
// app.claim_referral_retries: the two cross-tenant functions.
//
// Safe to repeat: work on one referral takes turns (an advisory lock on the
// referred site), each step is written down as it happens, a credit is unique
// per referral and side in the database, and each Stripe balance transaction
// has its own idempotency key, which a retry also finds in Stripe's metadata.
import type { Language, Plan, ReferralSection, SubscriptionStatus } from '@app/shared';
import { REFERRAL_YEARLY_CAP, normalizeReferralCode, referralLink } from '@app/shared/referrals';
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import type { TemplateName } from '../email/templates.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import type { BillingEvent, BillingProvider, PaidInvoiceEvent } from './provider.ts';
import {
  freeMonthCents,
  newReferralCode,
  RETRY_LIMIT,
  retryDelayMs,
  shareACompanyDomain,
  shareAnAddress,
} from './referral-rules.ts';

export const AUDIT = {
  codeCreated: 'referral.code_created',
  attributed: 'referral.attributed',
  rewarded: 'referral.rewarded',
  notEligible: 'referral.not_eligible',
  capReached: 'referral.cap_reached',
  creditFailed: 'referral.credit_failed',
  creditReversed: 'referral.credit_reversed',
  refundAfterCredit: 'referral.refund_after_credit',
} as const;

type Side = 'referrer' | 'referred';
export type NotEligibleReason =
  | 'same_organization'
  | 'demo'
  | 'same_email'
  | 'same_customer'
  | 'same_card'
  | 'same_domain'
  | 'refunded_before_reward';

export interface ReferralDeps {
  provider: BillingProvider;
  /** The app's origin: links in the emails point here. */
  publicUrl: string;
  /** Called after email was queued, to send it now. */
  emailQueued: () => void;
  log: {
    warn: (data: object, message: string) => void;
    error: (data: object, message: string) => void;
  };
  now?: () => Date;
}

const ENDED: ReadonlySet<string> = new Set(['canceled', 'incomplete_expired']);

const audit = (
  tx: TenantTx,
  orgId: string,
  action: string,
  data: object,
  actor: { type: 'system' } | { type: 'user'; id: string } = { type: 'system' },
) =>
  tx
    .insertInto('audit_log')
    .values({
      org_id: orgId,
      actor_type: actor.type,
      actor_id: actor.type === 'user' ? actor.id : null,
      action,
      subject_type: 'referral',
      data: JSON.stringify(data),
    })
    .execute();

/** A Stripe error's code (or type), never its message: messages can carry key fragments. */
const errorCode = (err: unknown): string => {
  const e = err as { code?: unknown; type?: unknown };
  const code = typeof e.code === 'string' ? e.code : typeof e.type === 'string' ? e.type : 'error';
  return code.slice(0, 100);
};

// ── Setup, Refer a plant ──────────────────────────────────────────────────

/**
 * The site's code, made the first time an owner or admin opens the section:
 * every site has one when it is first looked for, and sign-up stays as it is.
 */
async function codeOf(tx: TenantTx, orgId: string, userId: string): Promise<string> {
  const existing = await tx.selectFrom('referral_codes').select('code').executeTakeFirst();
  if (existing) return existing.code;
  // 31^8 codes: a clash is rare; another try takes a fresh one.
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newReferralCode();
    const clash = await sql<{ id: string | null }>`SELECT app.referrer_for_code(${code}) AS id`
      .execute(tx)
      .then((r) => r.rows[0]?.id ?? null);
    if (clash) continue;
    const made = await tx
      .insertInto('referral_codes')
      .values({ org_id: orgId, code })
      .onConflict((oc) => oc.doNothing())
      .returning('code')
      .executeTakeFirst();
    if (!made) {
      // Two first openings at once: the other one's code stands.
      const other = await tx.selectFrom('referral_codes').select('code').executeTakeFirst();
      if (other) return other.code;
      continue;
    }
    await audit(tx, orgId, AUDIT.codeCreated, { code }, { type: 'user', id: userId });
    return made.code;
  }
  throw new Error('could not make a unique referral code');
}

export async function referralSection(
  tx: TenantTx,
  actor: { orgId: string; userId: string },
  publicUrl: string,
  now = new Date(),
): Promise<ReferralSection> {
  const org = await tx.selectFrom('organizations').select('is_demo').executeTakeFirstOrThrow();
  // The demo site is never a referrer (decision 0049); it has no staff to ask anyway.
  if (org.is_demo) throw new Error('the demo site has no referral link');
  const code = await codeOf(tx, actor.orgId, actor.userId);
  const sites = await tx
    .selectFrom('referred_sites')
    .select(['signed_up_at', 'status', 'rewarded_at'])
    .orderBy('signed_up_at', 'desc')
    .execute();
  const yearStart = Date.UTC(now.getUTCFullYear(), 0, 1);
  return {
    code,
    link: referralLink(publicUrl, code),
    referred: sites.length,
    paying: sites.filter((s) => s.status === 'credit_added' || s.status === 'paying_no_credit')
      .length,
    monthsThisYear: sites.filter((s) => s.rewarded_at && s.rewarded_at.getTime() >= yearStart)
      .length,
    cap: REFERRAL_YEARLY_CAP,
    sites: sites.map((s) => ({
      signedUpAt: s.signed_up_at.toISOString(),
      status: s.status as ReferralSection['sites'][number]['status'],
    })),
  };
}

// ── Sign-up ───────────────────────────────────────────────────────────────

/** The site a code belongs to, or null. Malformed or unknown codes are simply null. */
export async function referrerOf(db: Database | TenantTx, raw: string | undefined) {
  const code = normalizeReferralCode(raw);
  if (!code) return null;
  const { rows } = await sql<{
    id: string | null;
  }>`SELECT app.referrer_for_code(${code}) AS id`.execute(db);
  const id = rows[0]?.id ?? null;
  return id ? { orgId: id, code } : null;
}

/**
 * Inside sign-up's own transaction (createCustomer's hook): the referral, in
 * the new site, and its audit entry. Nothing for an unknown code.
 */
export async function attributeReferral(
  tx: TenantTx,
  created: { orgId: string; ownerId: string },
  raw: string | undefined,
): Promise<{ referralId: string; referrerOrgId: string } | null> {
  const referrer = await referrerOf(tx, raw);
  if (!referrer || referrer.orgId === created.orgId) return null;
  const row = await tx
    .insertInto('referrals')
    .values({ org_id: created.orgId, referrer_org_id: referrer.orgId, code: referrer.code })
    .returning('id')
    .executeTakeFirstOrThrow();
  await audit(
    tx,
    created.orgId,
    AUDIT.attributed,
    { referralId: row.id, code: referrer.code },
    { type: 'user', id: created.ownerId },
  );
  return { referralId: row.id, referrerOrgId: referrer.orgId };
}

/**
 * The referrer's line for this referral, after sign-up has committed (it is
 * another customer's row). Made again by any later step if this one is lost.
 */
async function syncReferrerLine(
  db: Database,
  referral: { id: string; referrerOrgId: string; createdAt: Date },
  change: { status?: string; rewardedAt?: Date } = {},
): Promise<void> {
  await withTenant(db, referral.referrerOrgId, async (tx) => {
    if (!(await tx.selectFrom('organizations').select('id').executeTakeFirst())) return;
    await tx
      .insertInto('referred_sites')
      .values({
        org_id: referral.referrerOrgId,
        referral_id: referral.id,
        signed_up_at: referral.createdAt,
        status: change.status ?? 'signed_up',
        rewarded_at: change.rewardedAt ?? null,
      })
      .onConflict((oc) =>
        oc.column('referral_id').doUpdateSet({
          ...(change.status ? { status: change.status } : {}),
          ...(change.rewardedAt
            ? { rewarded_at: sql`coalesce(referred_sites.rewarded_at, ${change.rewardedAt})` }
            : {}),
          updated_at: new Date(),
        }),
      )
      .execute();
  });
}

/** After sign-up has committed: the referrer's line "Site signed up <date>". */
export async function referralSignedUp(
  db: Database,
  referred: { orgId: string },
  log: ReferralDeps['log'],
): Promise<void> {
  try {
    const r = await withTenant(db, referred.orgId, (tx) =>
      tx.selectFrom('referrals').select(['id', 'referrer_org_id', 'created_at']).executeTakeFirst(),
    );
    if (r)
      await syncReferrerLine(db, {
        id: r.id,
        referrerOrgId: r.referrer_org_id,
        createdAt: r.created_at,
      });
  } catch (err) {
    // Never a reason for sign-up to fail; the next step makes the line again.
    log.error({ err }, 'referral: the referrer line was not written');
  }
}

// ── The reward ────────────────────────────────────────────────────────────

interface ReferralRow {
  id: string;
  org_id: string;
  referrer_org_id: string;
  status: string;
  referrer_outcome: string | null;
  card_check: string | null;
  attempts: number;
  created_at: Date;
}

interface SiteFacts {
  exists: boolean;
  name: string;
  isDemo: boolean;
  /** Owners' addresses, with the language each gets email in. */
  owners: { email: string; language: Language }[];
  /** Every user's address, deactivated ones too. */
  emails: string[];
  sub: {
    customerId: string;
    subscriptionId: string;
    status: SubscriptionStatus;
    plan: Plan | null;
    unitAmountCents: number | null;
    ended: boolean;
  } | null;
}

async function factsOf(db: Database, orgId: string): Promise<SiteFacts> {
  return withTenant(db, orgId, async (tx) => {
    const org = await tx.selectFrom('organizations').select(['name', 'is_demo']).executeTakeFirst();
    if (!org) return { exists: false, name: '', isDemo: false, owners: [], emails: [], sub: null };
    const users = await tx
      .selectFrom('users as u')
      // The language the owner gets arrival emails in, where they are a host.
      .leftJoin('hosts as h', (j) => j.on(sql`lower(h.email)`, '=', sql`lower(u.email)`))
      .select(['u.email', 'u.role', 'u.deactivated_at', 'u.helper_until', 'h.language'])
      .execute();
    const owners = new Map<string, Language>();
    for (const u of users)
      if (u.role === 'owner' && !u.deactivated_at && !u.helper_until && !owners.has(u.email))
        owners.set(u.email, (u.language ?? 'en') as Language);
    const sub = await tx
      .selectFrom('subscriptions')
      .select([
        'stripe_customer_id',
        'stripe_subscription_id',
        'status',
        'plan',
        'unit_amount_cents',
        'ended_at',
      ])
      .executeTakeFirst();
    return {
      exists: true,
      name: org.name,
      isDemo: org.is_demo,
      owners: [...owners].map(([email, language]) => ({ email, language })),
      emails: [...new Set(users.map((u) => u.email))],
      sub: sub
        ? {
            customerId: sub.stripe_customer_id,
            subscriptionId: sub.stripe_subscription_id,
            status: sub.status as SubscriptionStatus,
            plan: (sub.plan ?? null) as Plan | null,
            unitAmountCents: sub.unit_amount_cents,
            ended: ENDED.has(sub.status) || sub.ended_at !== null,
          }
        : null,
    };
  });
}

/** What started this attempt. */
export type SettleTrigger =
  | { kind: 'invoice'; invoice: PaidInvoiceEvent }
  /** The subscription went active, or the jobs loop: read the paid invoices from Stripe. */
  | { kind: 'check' };

export type SettleOutcome =
  'none' | 'not_paid' | 'not_eligible' | 'rewarded' | 'retrying' | 'already';

/** Work on one referral takes turns: the lock is the referred site's. */
async function holdingReferralLock<T>(
  db: Database,
  referredOrgId: string,
  work: (conn: Database) => Promise<T>,
): Promise<T> {
  return db.connection().execute(async (conn) => {
    const key = `referral:${referredOrgId}`;
    await sql`SELECT pg_advisory_lock(hashtextextended(${key}, 0))`.execute(conn);
    try {
      return await work(conn);
    } finally {
      await sql`SELECT pg_advisory_unlock(hashtextextended(${key}, 0))`.execute(conn);
    }
  });
}

const readReferral = (db: Database, orgId: string) =>
  withTenant(db, orgId, (tx) =>
    tx
      .selectFrom('referrals')
      .select([
        'id',
        'org_id',
        'referrer_org_id',
        'status',
        'referrer_outcome',
        'card_check',
        'attempts',
        'created_at',
      ])
      .executeTakeFirst(),
  ) as Promise<ReferralRow | undefined>;

/** Puts the next attempt off with backoff; after RETRY_LIMIT, it waits for review. */
async function retryLater(db: Database, r: ReferralRow, now: Date, step: string): Promise<void> {
  const attempts = r.attempts + 1;
  const giveUp = attempts >= RETRY_LIMIT;
  await withTenant(db, r.org_id, async (tx) => {
    await tx
      .updateTable('referrals')
      .set({
        attempts,
        next_attempt_at: giveUp ? null : new Date(now.getTime() + retryDelayMs(attempts)),
        updated_at: now,
      })
      .execute();
    if (giveUp)
      await audit(tx, r.org_id, AUDIT.creditFailed, {
        referralId: r.id,
        step,
        attempts,
        gaveUp: true,
      });
  });
}

/**
 * Settles a referral of the referred site, if it has one: decides once, on
 * its first paid invoice, whether both sites get a free month, then credits
 * each side in Stripe. Repeating it changes nothing that is done.
 */
export async function settleReferral(
  db: Database,
  deps: ReferralDeps,
  referredOrgId: string,
  trigger: SettleTrigger,
): Promise<SettleOutcome> {
  const now = deps.now?.() ?? new Date();
  return holdingReferralLock(db, referredOrgId, async (conn) => {
    let r = await readReferral(conn, referredOrgId);
    if (!r) return 'none';
    if (r.status === 'signed_up') {
      const paid = await firstPaidInvoice(conn, deps, r, trigger, now);
      if (paid === 'retrying') return 'retrying';
      if (!paid) return 'not_paid';
      const decided = await decide(conn, deps, r, paid.invoiceId, now);
      if (decided === 'not_eligible') return 'not_eligible';
      r = (await readReferral(conn, referredOrgId)) ?? r;
    }
    if (r.status !== 'crediting') return 'already';
    return creditSides(conn, deps, r, now);
  });
}

/** The invoice that earns it: a paid one with money on it, never the trial's $0 one. */
async function firstPaidInvoice(
  db: Database,
  deps: ReferralDeps,
  r: ReferralRow,
  trigger: SettleTrigger,
  now: Date,
): Promise<{ invoiceId: string } | null | 'retrying'> {
  const clear = () =>
    withTenant(db, r.org_id, (tx) =>
      tx.updateTable('referrals').set({ next_attempt_at: null, updated_at: now }).execute(),
    );
  if (trigger.kind === 'invoice') {
    // The trial's $0 invoice, or one paid wholly by credit: not yet.
    if (trigger.invoice.amountPaidCents <= 0) return null;
    return { invoiceId: trigger.invoice.invoiceId };
  }
  const sub = await withTenant(db, r.org_id, (tx) =>
    tx.selectFrom('subscriptions').select('stripe_subscription_id').executeTakeFirst(),
  );
  if (!sub) {
    await clear();
    return null;
  }
  try {
    const paid = await deps.provider.paidInvoices([sub.stripe_subscription_id]);
    const first = paid[0];
    if (!first) await clear();
    return first ? { invoiceId: first.invoiceId } : null;
  } catch (err) {
    deps.log.warn({ code: errorCode(err) }, 'referral: reading invoices from Stripe failed');
    await retryLater(db, r, now, 'read');
    return 'retrying';
  }
}

/**
 * The self-referral checks, in order. reason null: eligible. The referred
 * site's card fingerprint comes back either way, to be kept on its row.
 */
async function checkEligible(
  deps: ReferralDeps,
  r: ReferralRow,
  referred: SiteFacts,
  referrer: SiteFacts,
): Promise<{ reason: NotEligibleReason | null; card: string | null; cardCheck: string }> {
  const early = (reason: NotEligibleReason) => ({ reason, card: null, cardCheck: 'not_reached' });
  if (r.referrer_org_id === r.org_id) return early('same_organization');
  if (referred.isDemo || referrer.isDemo) return early('demo');
  const referredOwners = referred.owners.map((o) => o.email);
  if (shareAnAddress(referredOwners, referrer.emails)) return early('same_email');
  if (referred.sub && referrer.sub && referred.sub.customerId === referrer.sub.customerId)
    return early('same_customer');
  // Card fingerprints, read from Stripe now. One that cannot be read (no
  // card, another kind of payment method, or Stripe failing) skips this check,
  // and the audit entry says so.
  const read = async (sub: SiteFacts['sub']) => {
    if (!sub) return null;
    try {
      return await deps.provider.readCardFingerprint(sub.subscriptionId);
    } catch (err) {
      deps.log.warn({ code: errorCode(err) }, 'referral: card fingerprint not read');
      return null;
    }
  };
  const card = await read(referred.sub);
  const theirs = referrer.exists ? await read(referrer.sub) : null;
  const cardCheck = card && theirs ? 'compared' : 'skipped: fingerprint not readable';
  if (card && theirs && card === theirs) return { reason: 'same_card', card, cardCheck };
  if (shareACompanyDomain(referredOwners, referrer.emails))
    return { reason: 'same_domain', card, cardCheck };
  return { reason: null, card, cardCheck };
}

async function decide(
  db: Database,
  deps: ReferralDeps,
  r: ReferralRow,
  invoiceId: string,
  now: Date,
): Promise<'crediting' | 'not_eligible'> {
  const referred = await factsOf(db, r.org_id);
  const referrer = await factsOf(db, r.referrer_org_id);
  const checked = await checkEligible(deps, r, referred, referrer);
  const { card, cardCheck } = checked;
  const line = { id: r.id, referrerOrgId: r.referrer_org_id, createdAt: r.created_at };

  if (checked.reason) {
    const reason = checked.reason;
    const data = { referralId: r.id, reason, invoiceId, cardCheck };
    await syncReferrerLine(db, line, { status: 'not_eligible' });
    if (referrer.exists)
      await withTenant(db, r.referrer_org_id, (tx) =>
        audit(tx, r.referrer_org_id, AUDIT.notEligible, { ...data, side: 'referrer' }),
      );
    await withTenant(db, r.org_id, async (tx) => {
      await tx
        .updateTable('referrals')
        .set({
          status: 'not_eligible',
          reason,
          invoice_id: invoiceId,
          card_fingerprint: card,
          card_check: cardCheck,
          decided_at: now,
          next_attempt_at: null,
          updated_at: now,
        })
        .execute();
      await audit(tx, r.org_id, AUDIT.notEligible, { ...data, side: 'referred' });
    });
    return 'not_eligible';
  }

  // What the referrer gets: decided with the referred site's credit, once.
  let outcome: 'credit' | 'cap_reached' | 'referrer_ended';
  if (!referrer.exists || !referrer.sub || referrer.sub.ended) {
    outcome = 'referrer_ended';
    await syncReferrerLine(db, line, { status: 'paying_no_credit' });
    if (referrer.exists)
      await withTenant(db, r.referrer_org_id, (tx) =>
        audit(tx, r.referrer_org_id, AUDIT.notEligible, {
          referralId: r.id,
          side: 'referrer',
          reason: 'referrer_ended',
          invoiceId,
        }),
      );
  } else {
    outcome = await withTenant(db, r.referrer_org_id, async (tx) => {
      // Two referred sites paying at once take turns on the referrer's count.
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'referrer:' + r.referrer_org_id}, 0))`.execute(
        tx,
      );
      const mine = await tx
        .selectFrom('referred_sites')
        .select('rewarded_at')
        .where('referral_id', '=', r.id)
        .executeTakeFirst();
      const yearStart = new Date(Date.UTC(now.getUTCFullYear(), 0, 1));
      const counted = await tx
        .selectFrom('referred_sites')
        .select(sql<number>`count(*)::int`.as('n'))
        .where('rewarded_at', '>=', yearStart)
        .where('referral_id', '<>', r.id)
        .executeTakeFirstOrThrow();
      const result =
        mine?.rewarded_at || counted.n < REFERRAL_YEARLY_CAP ? 'credit' : 'cap_reached';
      await tx
        .insertInto('referred_sites')
        .values({
          org_id: r.referrer_org_id,
          referral_id: r.id,
          signed_up_at: r.created_at,
          status: result === 'credit' ? 'credit_added' : 'paying_no_credit',
          rewarded_at: result === 'credit' ? now : null,
        })
        .onConflict((oc) =>
          oc.column('referral_id').doUpdateSet({
            status: result === 'credit' ? 'credit_added' : 'paying_no_credit',
            rewarded_at:
              result === 'credit' ? sql`coalesce(referred_sites.rewarded_at, ${now})` : null,
            updated_at: now,
          }),
        )
        .execute();
      if (result === 'cap_reached')
        await audit(tx, r.referrer_org_id, AUDIT.capReached, {
          referralId: r.id,
          cap: REFERRAL_YEARLY_CAP,
          year: now.getUTCFullYear(),
        });
      return result;
    });
  }

  await withTenant(db, r.org_id, (tx) =>
    tx
      .updateTable('referrals')
      .set({
        status: 'crediting',
        referrer_outcome: outcome,
        invoice_id: invoiceId,
        card_fingerprint: card,
        card_check: cardCheck,
        decided_at: now,
        // Until every credit has landed: a crash before then is picked up by the jobs loop.
        next_attempt_at: new Date(now.getTime() + retryDelayMs(1)),
        updated_at: now,
      })
      .execute(),
  );
  return 'crediting';
}

/** Credits each side still owed, in Stripe, and writes each down. */
async function creditSides(
  db: Database,
  deps: ReferralDeps,
  r: ReferralRow,
  now: Date,
): Promise<SettleOutcome> {
  const sides: Side[] = [
    'referred',
    ...(r.referrer_outcome === 'credit' ? ['referrer' as const] : []),
  ];
  const referredName = await withTenant(db, r.org_id, (tx) =>
    tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow(),
  );
  let queued = false;
  for (const side of sides) {
    const orgId = side === 'referred' ? r.org_id : r.referrer_org_id;
    const facts = await factsOf(db, orgId);
    if (!facts.exists) continue;
    const done = await withTenant(db, orgId, (tx) =>
      tx
        .selectFrom('referral_credits')
        .select('id')
        .where('referral_id', '=', r.id)
        .where('side', '=', side)
        .where('kind', '=', 'credited')
        .executeTakeFirst(),
    );
    if (done) continue;
    const failed = async (code: string) => {
      await withTenant(db, orgId, async (tx) => {
        await tx
          .insertInto('referral_credits')
          .values({
            org_id: orgId,
            referral_id: r.id,
            side,
            kind: 'failed',
            error_code: code,
            stripe_customer_id: facts.sub?.customerId ?? null,
          })
          .execute();
        await audit(tx, orgId, AUDIT.creditFailed, { referralId: r.id, side, code });
      });
      await retryLater(db, r, now, `credit:${side}`);
    };
    const amountCents = facts.sub
      ? freeMonthCents(facts.sub.plan, facts.sub.unitAmountCents)
      : null;
    if (!facts.sub || amountCents === null) {
      await failed('no_price');
      return 'retrying';
    }
    let credit;
    try {
      credit = await deps.provider.creditCustomerBalance({
        customerId: facts.sub.customerId,
        amountCents,
        idempotencyKey: `entrisa-referral-${r.id}-${side}`,
        metadata: { referral: r.id, side },
      });
    } catch (err) {
      deps.log.warn({ side, code: errorCode(err) }, 'referral: Stripe refused the credit');
      await failed(errorCode(err));
      return 'retrying';
    }
    queued =
      (await withTenant(db, orgId, async (tx) => {
        const row = await tx
          .insertInto('referral_credits')
          .values({
            org_id: orgId,
            referral_id: r.id,
            side,
            kind: 'credited',
            amount_cents: credit.amountCents,
            currency: credit.currency,
            stripe_customer_id: facts.sub?.customerId ?? null,
            stripe_balance_transaction_id: credit.balanceTransactionId,
          })
          .onConflict((oc) =>
            oc.columns(['referral_id', 'side']).where('kind', '=', 'credited').doNothing(),
          )
          .returning('id')
          .executeTakeFirst();
        if (!row) return false;
        await audit(tx, orgId, AUDIT.rewarded, {
          referralId: r.id,
          side,
          amountCents: credit.amountCents,
          balanceTransactionId: credit.balanceTransactionId,
          cardCheck: r.card_check,
        });
        // To the site's owners, in their language, once per credit.
        for (const owner of facts.owners)
          await tx
            .insertInto('outbound_emails')
            .values({
              org_id: orgId,
              to_address: owner.email,
              template: (side === 'referrer'
                ? 'referral_credit_referrer'
                : 'referral_credit_referred') satisfies TemplateName,
              language: owner.language,
              data: JSON.stringify({
                organizationName: facts.name,
                ...(side === 'referrer' ? { referredName: referredName.name } : {}),
                amountCents: credit.amountCents,
                link: new URL('/app/setup#refer', deps.publicUrl).toString(),
              }),
            })
            .execute();
        return facts.owners.length > 0;
      })) || queued;
  }
  await withTenant(db, r.org_id, (tx) =>
    tx
      .updateTable('referrals')
      .set({ status: 'rewarded', next_attempt_at: null, updated_at: now })
      .execute(),
  );
  if (queued) deps.emailQueued();
  return 'rewarded';
}

// ── After the 60-day refund (decision 0080) ───────────────────────────────

/**
 * The referred site took the 60-day refund. Before a reward: it never comes.
 * After: credit not yet used is taken back on both sides; credit already used
 * stays, and is written down for review (referral.refund_after_credit).
 */
export async function reverseReferral(
  db: Database,
  deps: ReferralDeps,
  referredOrgId: string,
): Promise<'none' | 'reversed' | 'retrying' | 'refused'> {
  const now = deps.now?.() ?? new Date();
  return holdingReferralLock(db, referredOrgId, async (conn) => {
    const r = await readReferral(conn, referredOrgId);
    if (!r || r.status === 'not_eligible' || r.status === 'reversed') return 'none';
    const line = { id: r.id, referrerOrgId: r.referrer_org_id, createdAt: r.created_at };
    if (r.status === 'signed_up') {
      await syncReferrerLine(conn, line, { status: 'not_eligible' });
      await withTenant(conn, r.org_id, async (tx) => {
        await tx
          .updateTable('referrals')
          .set({
            status: 'not_eligible',
            reason: 'refunded_before_reward',
            decided_at: now,
            next_attempt_at: null,
            updated_at: now,
          })
          .execute();
        await audit(tx, r.org_id, AUDIT.notEligible, {
          referralId: r.id,
          side: 'referred',
          reason: 'refunded_before_reward',
        });
      });
      return 'refused';
    }
    if (r.status !== 'reversing') {
      await syncReferrerLine(conn, line, { status: 'refunded' });
      await withTenant(conn, r.org_id, (tx) =>
        tx
          .updateTable('referrals')
          .set({
            status: 'reversing',
            next_attempt_at: new Date(now.getTime() + retryDelayMs(1)),
            updated_at: now,
          })
          .execute(),
      );
    }
    for (const side of ['referred', 'referrer'] as const) {
      const orgId = side === 'referred' ? r.org_id : r.referrer_org_id;
      const rows = await withTenant(conn, orgId, (tx) =>
        tx
          .selectFrom('referral_credits')
          .select(['kind', 'amount_cents', 'stripe_customer_id'])
          .where('referral_id', '=', r.id)
          .where('side', '=', side)
          .where('kind', 'in', ['credited', 'reversed'])
          .execute(),
      );
      const credited = rows.find((x) => x.kind === 'credited');
      if (!credited?.stripe_customer_id || rows.some((x) => x.kind === 'reversed')) continue;
      const customerId = credited.stripe_customer_id;
      const creditCents = credited.amount_cents ?? 0;
      let reversed: { amountCents: number; id: string | null } = { amountCents: 0, id: null };
      try {
        const unused = Math.min(creditCents, await deps.provider.unusedCredit(customerId));
        if (unused > 0) {
          const made = await deps.provider.reverseCustomerCredit({
            customerId,
            amountCents: unused,
            idempotencyKey: `entrisa-referral-${r.id}-${side}-reversal`,
            metadata: { referral: r.id, side, reversal: 'refund' },
          });
          reversed = { amountCents: made.amountCents, id: made.balanceTransactionId };
        }
      } catch (err) {
        const code = errorCode(err);
        await withTenant(conn, orgId, async (tx) => {
          await tx
            .insertInto('referral_credits')
            .values({
              org_id: orgId,
              referral_id: r.id,
              side,
              kind: 'failed',
              error_code: `reverse:${code}`.slice(0, 100),
              stripe_customer_id: customerId,
            })
            .execute();
          await audit(tx, orgId, AUDIT.creditFailed, {
            referralId: r.id,
            side,
            step: 'reverse',
            code,
          });
        });
        await retryLater(conn, r, now, `reverse:${side}`);
        return 'retrying';
      }
      await withTenant(conn, orgId, async (tx) => {
        const row = await tx
          .insertInto('referral_credits')
          .values({
            org_id: orgId,
            referral_id: r.id,
            side,
            kind: 'reversed',
            amount_cents: reversed.amountCents,
            currency: 'usd',
            stripe_customer_id: customerId,
            stripe_balance_transaction_id: reversed.id,
          })
          .onConflict((oc) =>
            oc.columns(['referral_id', 'side']).where('kind', '=', 'reversed').doNothing(),
          )
          .returning('id')
          .executeTakeFirst();
        if (!row) return;
        await audit(tx, orgId, AUDIT.creditReversed, {
          referralId: r.id,
          side,
          amountCents: reversed.amountCents,
          balanceTransactionId: reversed.id,
        });
        if (reversed.amountCents < creditCents)
          await audit(tx, orgId, AUDIT.refundAfterCredit, {
            referralId: r.id,
            side,
            usedCents: creditCents - reversed.amountCents,
          });
      });
    }
    await withTenant(conn, r.org_id, (tx) =>
      tx
        .updateTable('referrals')
        .set({ status: 'reversed', next_attempt_at: null, updated_at: now })
        .execute(),
    );
    return 'reversed';
  });
}

// ── From Stripe's webhook, and the jobs loop ──────────────────────────────

/**
 * After the webhook has applied its event: the referrer's line follows the
 * referred site into its trial; its first paid invoice settles the referral;
 * a subscription turning active is the safety net, read from Stripe. Never
 * throws: billing's own handling has already been answered for, and anything
 * left undone is picked up by the jobs loop.
 */
export async function referralAfterEvent(
  db: Database,
  deps: ReferralDeps,
  event: BillingEvent,
): Promise<SettleOutcome | 'ignored'> {
  const orgId = event.invoice?.orgId ?? event.subscription?.orgId;
  if (!orgId) return 'ignored';
  try {
    const now = deps.now?.() ?? new Date();
    const r = await readReferral(db, orgId);
    if (!r) return 'none';
    const line = { id: r.id, referrerOrgId: r.referrer_org_id, createdAt: r.created_at };
    if (event.subscription?.status === 'trialing' && r.status === 'signed_up')
      await syncReferrerLine(db, line, { status: 'in_trial' });
    const paid = event.invoice && event.invoice.amountPaidCents > 0;
    const active = event.subscription?.status === 'active';
    if (r.status !== 'signed_up' || !(paid || active)) return 'already';
    // Written first, so a crash in what follows is retried by the jobs loop.
    await withTenant(db, orgId, (tx) =>
      tx
        .updateTable('referrals')
        .set({ next_attempt_at: new Date(now.getTime() + retryDelayMs(1)), updated_at: now })
        .where('status', '=', 'signed_up')
        .execute(),
    );
    return await settleReferral(
      db,
      deps,
      orgId,
      event.invoice ? { kind: 'invoice', invoice: event.invoice } : { kind: 'check' },
    );
  } catch (err) {
    deps.log.error({ err }, 'referral: handling a billing event failed; the jobs loop retries');
    return 'retrying';
  }
}

/** The jobs loop: referrals with work due again, at every site. */
export async function retryReferrals(db: Database, deps: ReferralDeps): Promise<number> {
  const { rows } = await sql<{
    org_id: string;
    referral_id: string;
  }>`SELECT * FROM app.claim_referral_retries(${20})`.execute(db);
  for (const due of rows) {
    try {
      const r = await readReferral(db, due.org_id);
      if (r?.status === 'reversing') await reverseReferral(db, deps, due.org_id);
      else await settleReferral(db, deps, due.org_id, { kind: 'check' });
    } catch (err) {
      deps.log.error({ err }, 'referral: retry failed');
    }
  }
  return rows.length;
}
