// A site's locations, and adding one after sign-up (decision 0095). The plan
// is charged per location, so the subscription's quantity follows the number
// of locations: Stripe prorates the change. Visitor types, agreements and
// rules belong to the site, so a new location uses what is already set up.
import type {
  Language,
  LocationAdded,
  LocationInfo,
  LocationPreview,
  Plan,
  SubscriptionStatus,
} from '@app/shared';
import { sql } from 'kysely';
import { isLive } from '../billing/billing.ts';
import { discountState } from '../billing/discounts.ts';
import { PlanEndedError, type BillingProvider } from '../billing/provider.ts';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { insertLocation, isTimeZone } from './setup.ts';

/** Oldest first, each with its QR poster ("Main entrance") for the poster link. */
export async function listLocations(tx: TenantTx): Promise<LocationInfo[]> {
  const rows = await tx
    .selectFrom('locations as l')
    .select((eb) => [
      'l.id',
      'l.name',
      'l.timezone',
      'l.created_at',
      eb
        .selectFrom('entry_points as e')
        .select('e.id')
        .whereRef('e.location_id', '=', 'l.id')
        .where('e.kind', '=', 'qr')
        .where('e.revoked_at', 'is', null)
        .orderBy('e.created_at')
        .limit(1)
        .as('poster'),
    ])
    // A person with some of the locations sees theirs (decision 0106).
    .where(sql<boolean>`app.in_location_scope(l.id)`)
    .orderBy('l.created_at')
    .orderBy('l.id')
    .execute();
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    timezone: r.timezone,
    createdAt: r.created_at.toISOString(),
    posterEntryPointId: r.poster ?? null,
  }));
}

async function locationCount(tx: TenantTx): Promise<number> {
  const row = await tx
    .selectFrom('locations')
    .select(sql<number>`count(*)::int`.as('n'))
    .executeTakeFirstOrThrow();
  return row.n;
}

/** The stored subscription, when it is one Stripe still charges. */
async function liveSubscription(tx: TenantTx) {
  const sub = await tx
    .selectFrom('subscriptions')
    .select([
      'stripe_subscription_id',
      'status',
      'plan',
      'unit_amount_cents',
      'discount_name',
      'discount_percent_off',
      'discount_amount_off_cents',
      'discount_duration',
      'discount_ends_at',
    ])
    .executeTakeFirst();
  return sub && isLive(sub.status as SubscriptionStatus) ? sub : null;
}

/**
 * What one more location does to the plan, before anything is added. Every
 * amount is Stripe's: the price on the subscription and its invoice preview.
 */
export async function locationPreview(
  tx: TenantTx,
  provider: BillingProvider | null,
): Promise<LocationPreview> {
  const currentCount = await locationCount(tx);
  const newCount = currentCount + 1;
  const unbilled: LocationPreview = {
    currentCount,
    newCount,
    billing: 'none',
    plan: null,
    unitAmountCents: null,
    newTotalCents: null,
    prorationCents: null,
    trialEnd: null,
    endsOn: null,
    discount: null,
  };
  const sub = await liveSubscription(tx);
  if (!provider || !sub) return unbilled;
  let preview;
  try {
    preview = await provider.previewQuantity(sub.stripe_subscription_id, newCount);
  } catch (err) {
    // Ended in Stripe, and the webhook not in yet: nothing is charged now.
    if (err instanceof PlanEndedError) return unbilled;
    throw err;
  }
  return {
    currentCount,
    newCount,
    billing: 'billed',
    plan: preview.plan,
    unitAmountCents: preview.unitAmountCents,
    newTotalCents: preview.unitAmountCents === null ? null : preview.unitAmountCents * newCount,
    prorationCents: preview.prorationCents,
    trialEnd: preview.trialEnd?.toISOString() ?? null,
    endsOn: preview.endsAt?.toISOString() ?? null,
    // As Billing shows it (decision 0104): the new total above is before it.
    discount: discountState(sub, new Date()),
  };
}

export interface AddLocationActor {
  orgId: string;
  userId: string;
  role: 'owner' | 'admin';
  /** Where a failure to set the quantity back is reported. */
  log: { warn: (data: object, message: string) => void };
}

/**
 * Adds a location, its "Main entrance" QR code and an audit entry in one
 * transaction, then sets the subscription's quantity to the number of
 * locations before that transaction commits. If Stripe refuses, the
 * transaction rolls back: no location, and the plan is set back to the old
 * count in case Stripe made the change before failing to answer (decision
 * 0095). One key adds at most one location, however often it is sent.
 */
export async function addLocation(
  db: Database,
  provider: BillingProvider | null,
  actor: AddLocationActor,
  input: { key: string; name: string; timezone: string },
  publicUrl: string,
): Promise<{ added: LocationAdded; ownersEmailed: boolean }> {
  if (!isTimeZone(input.timezone)) throw badRequest('Choose a time zone from the list.');
  return withTenant(db, actor.orgId, async (tx) => {
    // The demo site (decision 0049) is never billed and keeps one location.
    const org = await tx
      .selectFrom('organizations')
      .select(['is_demo', 'name'])
      .executeTakeFirstOrThrow();
    if (org.is_demo) throw new HttpError(403, 'forbidden', 'The demo site has one location.');
    // One add at a time per site: each counts the locations the one before it
    // made, so two people adding at once end on the right quantity.
    await sql`SELECT pg_advisory_xact_lock(hashtextextended(${'locations:' + actor.orgId}, 0))`.execute(
      tx,
    );

    const sub = await liveSubscription(tx);
    const plan = (sub?.plan ?? null) as Plan | null;
    const totalFor = (n: number) =>
      sub?.unit_amount_cents != null ? sub.unit_amount_cents * n : null;

    // A double tap or a retry: the location the first one made, and nothing more.
    const earlier = await tx
      .selectFrom('locations')
      .select('id')
      .where('add_key', '=', input.key)
      .executeTakeFirst();
    if (earlier) {
      const locations = await listLocations(tx);
      const location = locations.find((l) => l.id === earlier.id);
      if (!location) throw new Error('location vanished');
      return {
        added: {
          location,
          locations,
          newTotalCents: provider ? totalFor(locations.length) : null,
          plan: provider ? plan : null,
        },
        ownersEmailed: false,
      };
    }

    const made = await insertLocation(tx, actor.orgId, {
      name: input.name,
      timezone: input.timezone,
      addKey: input.key,
    });
    const count = await locationCount(tx);
    await tx
      .insertInto('audit_log')
      .values({
        org_id: actor.orgId,
        actor_type: 'user',
        actor_id: actor.userId,
        action: 'location.added',
        subject_type: 'location',
        subject_id: made.id,
        // No free text in the audit log: the name is on the location itself.
        data: JSON.stringify({ role: actor.role, locations: count }),
      })
      .execute();

    // Raising the bill is an owner's business (decision 0022): when an admin
    // does it, every owner hears about it.
    let ownersEmailed = false;
    if (actor.role === 'admin') {
      const who = await tx
        .selectFrom('users')
        .select('name')
        .where('id', '=', actor.userId)
        .executeTakeFirstOrThrow();
      const owners = await tx
        .selectFrom('users as u')
        // The language the owner gets arrival emails in, where they are a host.
        .leftJoin('hosts as h', (j) => j.on(sql`lower(h.email)`, '=', sql`lower(u.email)`))
        .select(['u.email', 'h.language'])
        .where('u.role', '=', 'owner')
        .where('u.deactivated_at', 'is', null)
        .where('u.helper_until', 'is', null)
        .execute();
      const seen = new Set<string>();
      for (const owner of owners) {
        if (seen.has(owner.email)) continue;
        seen.add(owner.email);
        await tx
          .insertInto('outbound_emails')
          .values({
            org_id: actor.orgId,
            to_address: owner.email,
            template: 'location_added',
            language: (owner.language ?? 'en') as Language,
            data: JSON.stringify({
              organizationName: org.name,
              locationName: input.name,
              addedBy: who.name,
              locations: count,
              link: new URL('/app/setup#locations', publicUrl).toString(),
            }),
          })
          .execute();
        ownersEmailed = true;
      }
    }

    // The plan follows the number of locations, prorated by Stripe. Without a
    // live subscription nothing is charged; Checkout later counts every location.
    let billed = false;
    if (provider && sub) {
      const idempotencyKey = `location-add:${actor.orgId}:${input.key}`;
      try {
        await provider.setQuantity({
          subscriptionId: sub.stripe_subscription_id,
          quantity: count,
          idempotencyKey,
        });
        billed = true;
      } catch (err) {
        // Ended in Stripe, and the webhook not in yet: like no subscription.
        if (!(err instanceof PlanEndedError)) {
          // Stripe may have made the change and then failed to answer: set it
          // back to the count this rollback leaves, so nobody pays for a
          // location that does not exist. Best effort; the error stands.
          await provider
            .setQuantity({
              subscriptionId: sub.stripe_subscription_id,
              quantity: count - 1,
              idempotencyKey: `${idempotencyKey}:undo`,
            })
            .catch((undoErr: unknown) => {
              actor.log.warn(
                {
                  subscription: sub.stripe_subscription_id,
                  quantity: count - 1,
                  error: (undoErr as Error).message.slice(0, 200),
                },
                'location add: setting the quantity back failed; check it in Stripe',
              );
            });
          throw err;
        }
      }
    }

    const locations = await listLocations(tx);
    const location = locations.find((l) => l.id === made.id);
    if (!location) throw new Error('location vanished');
    return {
      added: {
        location,
        locations,
        newTotalCents: billed ? totalFor(count) : null,
        plan: billed ? plan : null,
      },
      ownersEmailed,
    };
  });
}
