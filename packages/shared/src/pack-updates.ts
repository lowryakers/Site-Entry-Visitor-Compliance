// Contracts for a pack update (decision 0078). A site's content is copied from
// an industry pack at sign-up and is the site's own from then on. When the
// pack changes, Setup offers the change; nothing reaches the site until an
// owner or admin applies it, and then as new rows: a new agreement
// revision, a new question, a new visitor type. Past signatures keep the
// words that were signed.
import { z } from 'zod';
import { LocalizedText } from './content.ts';

export const PACK_CHANGE_KINDS = [
  'type_added',
  'type_renamed',
  'type_documents',
  'type_agreement_added',
  'question_added',
  'question_changed',
  'agreement_added',
  'agreement_reworded',
  'agreement_settings',
  'type_removed',
  'question_removed',
  'agreement_removed',
] as const;
export const PackChangeKind = z.enum(PACK_CHANGE_KINDS);
export type PackChangeKind = z.infer<typeof PackChangeKind>;

/**
 * What applying does with one change:
 * - apply: the update makes it;
 * - yours: the site changed this itself since, so its own version is kept;
 * - exists: the site already has something with that name;
 * - retired: the site retired that agreement;
 * - kept: the pack no longer has it; an update never removes anything from a site;
 * - cannot: it depends on something the site no longer has.
 */
export const PACK_CHANGE_OUTCOMES = [
  'apply',
  'yours',
  'exists',
  'retired',
  'kept',
  'cannot',
] as const;
export const PackChangeOutcome = z.enum(PACK_CHANGE_OUTCOMES);
export type PackChangeOutcome = z.infer<typeof PackChangeOutcome>;

export const PackChange = z.object({
  kind: PackChangeKind,
  /** The visitor type it belongs to, by its name in the pack; null for an agreement. */
  typeName: LocalizedText.nullable(),
  /** The question's label, the agreement's title or the visitor type's name. */
  subject: LocalizedText,
  outcome: PackChangeOutcome,
});
export type PackChange = z.infer<typeof PackChange>;

export const PackUpdate = z.discriminatedUnion('status', [
  /** The site's content came from no recorded pack, or what it contained was not recorded. */
  z.object({ status: z.literal('unknown') }),
  /** The site started from this pack version, and the pack has not changed since. */
  z.object({
    status: z.literal('current'),
    packName: LocalizedText,
    version: z.int().min(1),
  }),
  z.object({
    status: z.literal('available'),
    packName: LocalizedText,
    fromVersion: z.int().min(1),
    toVersion: z.int().min(1),
    changes: z.array(PackChange),
  }),
]);
export type PackUpdate = z.infer<typeof PackUpdate>;

/** Apply exactly the update that was shown: a newer one, or one already applied, is refused. */
export const PackUpdateApply = z.strictObject({
  fromVersion: z.int().min(1),
  toVersion: z.int().min(1),
});
export type PackUpdateApply = z.infer<typeof PackUpdateApply>;

export const PackUpdateApplied = z.object({
  /** How many changes were made, and how many left the site as it was. */
  applied: z.int().min(0),
  kept: z.int().min(0),
  update: PackUpdate,
});
export type PackUpdateApplied = z.infer<typeof PackUpdateApplied>;
