// The owner's in-app request for a G2 review (decision 0064). Off unless both
// REVIEW_ASK_ENABLED and REVIEW_ASK_URL are set. Worked out on each page load:
// nothing is scheduled and nothing is emailed.
//
// Who and when: the owner only, of a site live 21+ days with 25+ completed
// check-ins, on a paid plan in good standing (never trialing, past_due or
// unpaid). "Not now" hides it for 60 days; a second "Not now" or a click on
// "Leave a review" ends it for good. Nothing here looks at how the customer
// feels about Entrisa: every eligible owner is asked the same way (G2's rules).
import type { ReviewAskAnswer, ReviewAskState, SubscriptionStatus } from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import type { UserRole } from '../http/access.ts';

export const DAY_MS = 86_400_000;
export const LIVE_DAYS = 21;
export const MIN_CHECK_INS = 25;
export const SNOOZE_DAYS = 60;
/** The second "Not now" is the last. */
export const MAX_DISMISSALS = 2;

export interface ReviewAskSettings {
  url: string;
}

/** What the decision is made from, read fresh on every request. */
export interface ReviewAskFacts {
  now: Date;
  role: UserRole;
  /** The demo site (decision 0049) has no owner; never asked all the same. */
  isDemo: boolean;
  billingEnabled: boolean;
  /** When the organization was created: "live since" with billing off. */
  orgCreatedAt: Date;
  /** The stored subscription's status; null when there is none. */
  subscriptionStatus: SubscriptionStatus | null;
  /** The first billing event Stripe sent this site: when its first subscription (trial included) began. */
  subscriptionStartedAt: Date | null;
  /** Visits that signed in. A screening refusal is never a visit (it is audit_log 'visit.blocked'). */
  completedCheckIns: number;
  /** The owner's earlier answers; null when never answered. */
  answers: { dismissals: number; hiddenUntil: Date | null; clickedAt: Date | null } | null;
  /** The owner's earlier answers to the testimonial prompt (decision 0103); null when never answered. */
  testimonial: { dismissals: number; hiddenUntil: Date | null; sentAt: Date | null } | null;
}

/** Why an owner is not (yet) asked anything: the rules both asks share. */
export type OwnerAskIneligible =
  | 'not_owner'
  | 'demo'
  | 'no_subscription'
  | 'trialing'
  | 'billing_problem'
  | 'not_active'
  | 'too_new'
  | 'too_few_check_ins';

export type ReviewAskReason =
  | 'off'
  | 'not_owner'
  | 'demo'
  | 'no_subscription'
  | 'trialing'
  | 'billing_problem'
  | 'not_active'
  | 'too_new'
  | 'too_few_check_ins'
  | 'clicked'
  | 'dismissed_twice'
  | 'snoozed'
  | 'show';

/**
 * Who may be asked at all, the same for the G2 banner and the testimonial
 * prompt (decision 0103): the owner, never the demo, a paid plan in good
 * standing, live 21+ days, 25+ completed check-ins. Pure, so every rule is
 * unit-tested on its own (test/unit/review-ask.test.ts).
 */
export function ownerAskEligibility(f: ReviewAskFacts): OwnerAskIneligible | 'eligible' {
  if (f.role !== 'owner') return 'not_owner';
  if (f.isDemo) return 'demo';

  let liveSince: Date;
  if (f.billingEnabled) {
    // Only a paying site in good standing. Trialing is never asked; past_due
    // and unpaid are an open billing problem; canceled, paused and incomplete
    // have their QR code off, so the product is not working for them right now.
    const status = f.subscriptionStatus;
    if (status === null) return 'no_subscription';
    if (status === 'trialing') return 'trialing';
    if (status === 'past_due' || status === 'unpaid') return 'billing_problem';
    if (status !== 'active') return 'not_active';
    if (!f.subscriptionStartedAt) return 'no_subscription';
    liveSince = f.subscriptionStartedAt;
  } else {
    // Billing off (development, tests): no trial or billing problem can exist,
    // so the site is live from its creation, and only the other rules apply.
    liveSince = f.orgCreatedAt;
  }
  if (f.now.getTime() - liveSince.getTime() < LIVE_DAYS * DAY_MS) return 'too_new';
  if (f.completedCheckIns < MIN_CHECK_INS) return 'too_few_check_ins';
  return 'eligible';
}

/**
 * Whether the banner shows, and the first rule that says no. Pure, so every
 * rule is unit-tested on its own (test/unit/review-ask.test.ts).
 */
export function reviewAskDecision(
  settings: ReviewAskSettings | null,
  f: ReviewAskFacts,
): ReviewAskReason {
  if (!settings || !settings.url) return 'off';
  const eligible = ownerAskEligibility(f);
  if (eligible !== 'eligible') return eligible;

  const a = f.answers;
  if (a?.clickedAt) return 'clicked';
  if (a && a.dismissals >= MAX_DISMISSALS) return 'dismissed_twice';
  if (a?.hiddenUntil && f.now < a.hiddenUntil) return 'snoozed';
  return 'show';
}

/** Reads the facts for the signed-in user's organization. */
export async function reviewAskFacts(
  tx: TenantTx,
  input: { now: Date; role: UserRole; billingEnabled: boolean; forUpdate?: boolean },
): Promise<ReviewAskFacts> {
  const org = await tx
    .selectFrom('organizations')
    .select(['created_at', 'is_demo'])
    .executeTakeFirstOrThrow();
  const sub = await tx.selectFrom('subscriptions').select('status').executeTakeFirst();
  const started = await tx
    .selectFrom('billing_events')
    .select(sql<Date | null>`min(received_at)`.as('at'))
    .executeTakeFirst();
  // Counted only up to the threshold: the answer is "25 or more", never a full scan.
  const checkIns = await sql<{ n: number }>`
    SELECT count(*)::int AS n FROM (SELECT 1 FROM visits LIMIT ${MIN_CHECK_INS}) v`.execute(tx);
  let answers = tx
    .selectFrom('review_asks')
    .select([
      'dismissals',
      'hidden_until',
      'clicked_at',
      'testimonial_dismissals',
      'testimonial_hidden_until',
      'testimonial_sent_at',
    ]);
  if (input.forUpdate) answers = answers.forUpdate();
  const row = await answers.executeTakeFirst();
  return {
    now: input.now,
    role: input.role,
    isDemo: org.is_demo,
    billingEnabled: input.billingEnabled,
    orgCreatedAt: org.created_at,
    subscriptionStatus: (sub?.status ?? null) as SubscriptionStatus | null,
    subscriptionStartedAt: started?.at ?? null,
    completedCheckIns: checkIns.rows[0]?.n ?? 0,
    answers: row
      ? { dismissals: row.dismissals, hiddenUntil: row.hidden_until, clickedAt: row.clicked_at }
      : null,
    testimonial: row
      ? {
          dismissals: row.testimonial_dismissals,
          hiddenUntil: row.testimonial_hidden_until,
          sentAt: row.testimonial_sent_at,
        }
      : null,
  };
}

export async function reviewAskState(
  tx: TenantTx,
  settings: ReviewAskSettings | null,
  input: { now: Date; role: UserRole; billingEnabled: boolean },
): Promise<ReviewAskState> {
  if (!settings) return { show: false };
  const decision = reviewAskDecision(settings, await reviewAskFacts(tx, input));
  return decision === 'show' ? { show: true, url: settings.url } : { show: false };
}

/**
 * Records the owner's answer, only while the banner is showing: a repeat (a
 * double tap, a second tab) changes nothing and writes nothing. The row is
 * locked first, so two answers at once cannot both count.
 */
export async function answerReviewAsk(
  tx: TenantTx,
  settings: ReviewAskSettings,
  input: {
    now: Date;
    orgId: string;
    userId: string;
    role: UserRole;
    billingEnabled: boolean;
    action: ReviewAskAnswer['action'];
  },
): Promise<{ recorded: boolean }> {
  await tx
    .insertInto('review_asks')
    .values({ org_id: input.orgId })
    .onConflict((oc) => oc.column('org_id').doNothing())
    .execute();
  const facts = await reviewAskFacts(tx, { ...input, forUpdate: true });
  if (reviewAskDecision(settings, facts) !== 'show') return { recorded: false };

  const dismissals = (facts.answers?.dismissals ?? 0) + (input.action === 'dismissed' ? 1 : 0);
  await tx
    .updateTable('review_asks')
    .set(
      input.action === 'clicked'
        ? { clicked_at: input.now, updated_at: input.now }
        : {
            dismissals,
            hidden_until: new Date(input.now.getTime() + SNOOZE_DAYS * DAY_MS),
            updated_at: input.now,
          },
    )
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: input.orgId,
      actor_type: 'user',
      actor_id: input.userId,
      action: input.action === 'clicked' ? 'review_ask.clicked' : 'review_ask.dismissed',
      subject_type: 'organization',
      subject_id: input.orgId,
      data: JSON.stringify(input.action === 'dismissed' ? { dismissals } : {}),
    })
    .execute();
  return { recorded: true };
}
