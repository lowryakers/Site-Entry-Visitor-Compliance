// The owner's testimonial prompt (decision 0097): "How's Entrisa working for
// your plant?", then a quote Lowry may publish by hand, or private feedback.
// Worked out on each load of On site, like the G2 banner (decision 0064), and
// for the same owners: it reuses ownerAskEligibility, rule for rule. It does
// not depend on the G2 settings: it shows with the G2 banner off.
//
// The two never show together. When the G2 banner would show, it goes first
// and this waits; it also waits 30 days after the owner last answered the G2
// banner, so the owner is never asked twice in a row. The G2 banner itself is
// unchanged and never reads anything from here, the rating least of all: G2's
// rules forbid asking only happy customers for a review.
//
// Stored: only what hiding and ending it need (review_asks' testimonial_*
// columns). The rating, the quote and the feedback go to the company's inbox as
// an email and are never stored anywhere else. Nothing is ever published.
import type { TestimonialAnswerParsed, TestimonialAskState } from '@app/shared';
import { COMPANY } from '@app/shared/legal';
import type { TenantTx } from '../db/tenant.ts';
import type { UserRole } from '../http/access.ts';
import {
  DAY_MS,
  MAX_DISMISSALS,
  SNOOZE_DAYS,
  ownerAskEligibility,
  reviewAskDecision,
  reviewAskFacts,
  type OwnerAskIneligible,
  type ReviewAskFacts,
  type ReviewAskSettings,
} from './review-ask.ts';

/** Days the prompt waits after the owner last answered the G2 banner. */
export const AFTER_G2_DAYS = 30;

export type TestimonialAskReason =
  | OwnerAskIneligible
  | 'sent'
  | 'dismissed_twice'
  | 'snoozed'
  | 'g2_first'
  | 'g2_just_asked'
  | 'show';

/** When the owner last answered the G2 banner, from what it stores; null when never. */
function lastG2Answer(f: ReviewAskFacts): Date | null {
  const a = f.answers;
  if (!a) return null;
  // Every "Not now" sets hidden_until to its own time plus the snooze.
  const dismissedAt = a.hiddenUntil ? a.hiddenUntil.getTime() - SNOOZE_DAYS * DAY_MS : null;
  const at = Math.max(a.clickedAt?.getTime() ?? -Infinity, dismissedAt ?? -Infinity);
  return Number.isFinite(at) ? new Date(at) : null;
}

/**
 * Whether the prompt shows, and the first rule that says no. Pure, so every
 * rule is unit-tested on its own (test/unit/testimonial-ask.test.ts). `g2` is
 * the G2 banner's settings, read only to keep the two apart.
 */
export function testimonialAskDecision(
  g2: ReviewAskSettings | null,
  f: ReviewAskFacts,
): TestimonialAskReason {
  const eligible = ownerAskEligibility(f);
  if (eligible !== 'eligible') return eligible;

  const t = f.testimonial;
  if (t?.sentAt) return 'sent';
  if (t && t.dismissals >= MAX_DISMISSALS) return 'dismissed_twice';
  if (t?.hiddenUntil && f.now < t.hiddenUntil) return 'snoozed';

  if (reviewAskDecision(g2, f) === 'show') return 'g2_first';
  const g2At = lastG2Answer(f);
  if (g2At && f.now.getTime() - g2At.getTime() < AFTER_G2_DAYS * DAY_MS) return 'g2_just_asked';
  return 'show';
}

export async function testimonialAskState(
  tx: TenantTx,
  g2: ReviewAskSettings | null,
  input: { now: Date; userId: string; role: UserRole; billingEnabled: boolean },
): Promise<TestimonialAskState> {
  const decision = testimonialAskDecision(g2, await reviewAskFacts(tx, input));
  if (decision !== 'show') return { show: false };
  // Pre-filled, so a quote needs no typing beyond the quote itself.
  const owner = await tx
    .selectFrom('users')
    .select('name')
    .where('id', '=', input.userId)
    .executeTakeFirstOrThrow();
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  return { show: true, name: owner.name, company: org.name };
}

/**
 * Records the owner's answer, only while the prompt is showing: a repeat (a
 * double tap, a second tab) changes nothing, writes nothing and sends nothing.
 * The row is locked first, so two answers at once cannot both count. A send
 * queues one email to the company's inbox and ends the prompt for good.
 */
export async function answerTestimonialAsk(
  tx: TenantTx,
  g2: ReviewAskSettings | null,
  input: {
    now: Date;
    orgId: string;
    userId: string;
    role: UserRole;
    billingEnabled: boolean;
    answer: TestimonialAnswerParsed;
  },
): Promise<{ recorded: boolean; emailQueued: boolean }> {
  await tx
    .insertInto('review_asks')
    .values({ org_id: input.orgId })
    .onConflict((oc) => oc.column('org_id').doNothing())
    .execute();
  const facts = await reviewAskFacts(tx, { ...input, forUpdate: true });
  if (testimonialAskDecision(g2, facts) !== 'show') return { recorded: false, emailQueued: false };

  const answer = input.answer;
  if (answer.action === 'dismissed') {
    const dismissals = (facts.testimonial?.dismissals ?? 0) + 1;
    await tx
      .updateTable('review_asks')
      .set({
        testimonial_dismissals: dismissals,
        testimonial_hidden_until: new Date(input.now.getTime() + SNOOZE_DAYS * DAY_MS),
        updated_at: input.now,
      })
      .execute();
    await audit(tx, input, 'testimonial_ask.dismissed', { dismissals });
    return { recorded: true, emailQueued: false };
  }

  await tx
    .updateTable('review_asks')
    .set({ testimonial_sent_at: input.now, updated_at: input.now })
    .execute();
  // No rating and no words in the audit log: only that it was sent.
  await audit(tx, input, 'testimonial_ask.sent', {});

  const owner = await tx
    .selectFrom('users')
    .select(['name', 'email'])
    .where('id', '=', input.userId)
    .executeTakeFirstOrThrow();
  const org = await tx.selectFrom('organizations').select('name').executeTakeFirstOrThrow();
  await tx
    .insertInto('outbound_emails')
    .values({
      org_id: input.orgId,
      to_address: COMPANY.email,
      template: 'testimonial',
      language: 'en',
      data: JSON.stringify({
        organizationName: org.name,
        ownerName: owner.name,
        ownerEmail: owner.email,
        ...answer,
      }),
    })
    .execute();
  return { recorded: true, emailQueued: true };
}

const audit = (
  tx: TenantTx,
  input: { orgId: string; userId: string },
  action: string,
  data: Record<string, unknown>,
) =>
  tx
    .insertInto('audit_log')
    .values({
      org_id: input.orgId,
      actor_type: 'user',
      actor_id: input.userId,
      action,
      subject_type: 'organization',
      subject_id: input.orgId,
      data: JSON.stringify(data),
    })
    .execute();
