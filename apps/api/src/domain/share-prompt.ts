// "Tell another plant manager" on On site (decision 0100): once a site is set
// up, owners and admins get a quiet, dismissible way to pass on the site's
// referral link (decision 0098). Worked out on each load of On site. Entrisa
// sends nothing: the page opens the person's own mail app or LinkedIn, or
// copies the link, and the server only records which of those was clicked.
import type { SharePromptAnswer, SharePromptState } from '@app/shared';
import { referralSection } from '../billing/referrals.ts';
import type { TenantTx } from '../db/tenant.ts';
import type { UserRole } from '../http/access.ts';
import { reviewAskDecision, reviewAskFacts, type ReviewAskSettings } from './review-ask.ts';
import { testimonialAskDecision } from './testimonial-ask.ts';

export const AUDIT = {
  dismissed: 'share_prompt.dismissed',
  shared: 'share_prompt.shared',
} as const;

export interface SharePromptFacts {
  role: UserRole;
  isDemo: boolean;
  /** Getting Started shows until the first visitor signs in. */
  hadVisitor: boolean;
  /** The G2 review banner (decision 0064) is showing: one prompt at a time. */
  reviewAskShowing: boolean;
  /** The testimonial prompt (decision 0103) is showing: it goes before this one. */
  testimonialShowing: boolean;
  dismissed: boolean;
}

export type SharePromptReason =
  'not_editor' | 'demo' | 'not_set_up' | 'review_ask' | 'testimonial' | 'dismissed' | 'show';

/** Whether the prompt shows, and the first rule that says no. Pure. */
export function sharePromptDecision(f: SharePromptFacts): SharePromptReason {
  if (f.role !== 'owner' && f.role !== 'admin') return 'not_editor';
  if (f.isDemo) return 'demo';
  if (!f.hadVisitor) return 'not_set_up';
  if (f.reviewAskShowing) return 'review_ask';
  if (f.testimonialShowing) return 'testimonial';
  if (f.dismissed) return 'dismissed';
  return 'show';
}

export interface SharePromptDeps {
  publicUrl: string;
  reviewAsk: ReviewAskSettings | null;
  billingEnabled: boolean;
}

async function facts(
  tx: TenantTx,
  deps: SharePromptDeps,
  input: { now: Date; role: UserRole },
): Promise<SharePromptFacts> {
  const org = await tx.selectFrom('organizations').select('is_demo').executeTakeFirstOrThrow();
  const visit = await tx.selectFrom('visits').select('id').limit(1).executeTakeFirst();
  const code = await tx
    .selectFrom('referral_codes')
    .select('share_prompt_dismissed_at')
    .executeTakeFirst();
  // The owner's asks, in order (G2, then the testimonial), read for the one
  // viewing: an admin is never asked either, so an admin's card never waits.
  const asks = visit
    ? await reviewAskFacts(tx, {
        now: input.now,
        role: input.role,
        billingEnabled: deps.billingEnabled,
      })
    : null;
  return {
    role: input.role,
    isDemo: org.is_demo,
    hadVisitor: visit !== undefined,
    reviewAskShowing: asks !== null && reviewAskDecision(deps.reviewAsk, asks) === 'show',
    testimonialShowing: asks !== null && testimonialAskDecision(deps.reviewAsk, asks) === 'show',
    dismissed: Boolean(code?.share_prompt_dismissed_at),
  };
}

export async function sharePromptState(
  tx: TenantTx,
  deps: SharePromptDeps,
  input: { now: Date; orgId: string; userId: string; role: UserRole },
): Promise<SharePromptState> {
  if (sharePromptDecision(await facts(tx, deps, input)) !== 'show') return { show: false };
  // Makes the site's code the first time, as Setup, Refer a plant does.
  const { link } = await referralSection(tx, input, deps.publicUrl, input.now);
  return { show: true, link };
}

/**
 * "Not now" ends it for the organization, counted once (a double tap or a
 * second tab changes nothing). Each share click is recorded with its channel.
 * Only for a site whose prompt could have shown: it has a referral code.
 */
export async function answerSharePrompt(
  tx: TenantTx,
  input: { now: Date; orgId: string; userId: string; answer: SharePromptAnswer },
): Promise<{ recorded: boolean }> {
  const org = await tx.selectFrom('organizations').select('is_demo').executeTakeFirstOrThrow();
  if (org.is_demo) return { recorded: false };
  const { answer } = input;
  if (answer.action === 'dismissed') {
    const done = await tx
      .updateTable('referral_codes')
      .set({ share_prompt_dismissed_at: input.now })
      .where('share_prompt_dismissed_at', 'is', null)
      .returning('org_id')
      .executeTakeFirst();
    if (!done) return { recorded: false };
  } else {
    const code = await tx.selectFrom('referral_codes').select('org_id').executeTakeFirst();
    if (!code) return { recorded: false };
  }
  await tx
    .insertInto('audit_log')
    .values({
      org_id: input.orgId,
      actor_type: 'user',
      actor_id: input.userId,
      action: answer.action === 'dismissed' ? AUDIT.dismissed : AUDIT.shared,
      subject_type: 'organization',
      subject_id: input.orgId,
      data: JSON.stringify(answer.action === 'shared' ? { channel: answer.channel } : {}),
    })
    .execute();
  return { recorded: true };
}
