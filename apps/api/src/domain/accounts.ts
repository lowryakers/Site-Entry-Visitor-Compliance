// Sign-up, emailed sign-in links, and sessions.
//
// Sign-in is by a link emailed to the user: no passwords to choose, forget or
// reset. A link works once, for 15 minutes. Using it opens a session: a random
// token in an HttpOnly cookie, stored only as a hash, valid for 30 days.
import { ACCEPTED_AT_SIGNUP, LEGAL_VERSIONS } from '@app/shared/legal';
import { hasLeanSetup, type Language, type Pack, type SessionInfo, type Setup } from '@app/shared';

/** The session, before the route adds how files are sent (decision 0058). */
export type StaffSession = Omit<
  SessionInfo,
  'uploads' | 'paperFormDrafts' | 'aiReading' | 'webhooks' | 'chatAlerts'
>;
import { sql } from 'kysely';
import type { Database } from '../db/database.ts';
import { withTenant, type TenantTx } from '../db/tenant.ts';
import { scopedLocations } from '../db/location-scope.ts';
import { HttpError } from '../http/http-error.ts';
import type { TemplateName } from '../email/templates.ts';
import { createCustomer, isTimeZone } from './setup.ts';
import { hashToken, newToken } from './tokens.ts';
import { badRequest } from '../http/http-error.ts';
import { orgTakesBookings } from './scheduling.ts';
import { attributeReferral, referralSignedUp } from '../billing/referrals.ts';

export const LOGIN_LINK_MINUTES = 15;
export const SESSION_DAYS = 30;

export interface AccountsContext {
  db: Database;
  /** Where links in emails point, e.g. https://site-entry.up.railway.app */
  publicUrl: string;
  /** Called after a transaction that queued email has committed. */
  emailQueued: () => void;
  /** The server offers scheduling (decision 0047): the session says so. */
  schedulingEnabled?: boolean;
  /** How a late document's file is sent (decision 0058). Absent: inline. */
  uploads?: 'inline' | 'direct';
  /** "Start from your current form" is offered (on with ANTHROPIC_API_KEY, decision 0083). */
  paperFormDrafts?: boolean;
  /** AI reading is on (decision 0108): ANTHROPIC_API_KEY set and AI_FEATURES not false. */
  aiReading?: boolean;
  /** A site's sign-ins can go to a webhook (decision 0077): the server has its key. */
  webhooks?: boolean;
  /** Host alerts can go to Slack, Teams or Google Chat (decision 0113): the server has CHAT_ALERTS_KEY. */
  chatAlerts?: boolean;
  /** Where a step after sign-up that must not fail it reports (decision 0098). */
  log?: {
    warn: (data: object, message: string) => void;
    error: (data: object, message: string) => void;
  };
}

/** How long an invitation's link works: long enough to be opened the next working day. */
export const INVITE_LINK_DAYS = 7;

/** Writes a sign-in link and the email carrying it, inside the caller's transaction. */
export async function queueLoginLink(
  tx: TenantTx,
  ctx: Pick<AccountsContext, 'publicUrl'>,
  target: { orgId: string; userId: string; email: string; name: string; organizationName: string },
  template: TemplateName,
  language: Language,
  extra: { validMinutes?: number; invitedBy?: string } = {},
): Promise<void> {
  const token = newToken();
  await tx
    .insertInto('login_tokens')
    .values({
      org_id: target.orgId,
      user_id: target.userId,
      token_hash: hashToken(token),
      expires_at: new Date(Date.now() + (extra.validMinutes ?? LOGIN_LINK_MINUTES) * 60_000),
    })
    .execute();
  await tx
    .insertInto('outbound_emails')
    .values({
      org_id: target.orgId,
      to_address: target.email,
      template,
      language,
      data: JSON.stringify({
        link: new URL(`/auth/${token}`, ctx.publicUrl).toString(),
        organizationName: target.organizationName,
        name: target.name,
        ...(extra.invitedBy ? { invitedBy: extra.invitedBy } : {}),
      }),
    })
    .execute();
}

export interface SignUp {
  organizationName: string;
  locationName: string;
  timezone: string;
  packId: string;
  setup: Setup;
  name: string;
  email: string;
  language: Language;
  acceptedLegal: { terms: string; privacy: string };
  /** The referral code from ?ref= (decision 0098); anything but a site's code is ignored. */
  ref?: string | undefined;
}

/** Whether this address already owns a site, anywhere. */
async function ownsASite(db: Database, email: string): Promise<boolean> {
  const { rows } = await sql<{ org_id: string; user_id: string }>`
    SELECT org_id, user_id FROM app.find_login_accounts(${email})`.execute(db);
  for (const account of rows) {
    const owner = await withTenant(db, account.org_id, (tx) =>
      tx
        .selectFrom('users')
        .select('id')
        .where('id', '=', account.user_id)
        .where('role', '=', 'owner')
        .executeTakeFirst(),
    );
    if (owner) return true;
  }
  return false;
}

/**
 * Creates the customer, or, when the address already owns a site, creates
 * nothing and emails it a sign-in link instead: one address, one trial. The
 * caller answers the same either way, so sign-up never tells a stranger which
 * addresses have accounts. orgId is null when nothing was created.
 */
export async function signUp(
  ctx: AccountsContext,
  packs: ReadonlyMap<string, Pack>,
  input: SignUp,
): Promise<{ orgId: string | null }> {
  const pack = packs.get(input.packId);
  if (!pack) throw badRequest('Choose one of the industries offered');
  if (input.setup === 'lean' && !hasLeanSetup(pack))
    throw badRequest('This industry has no lean setup');
  if (!isTimeZone(input.timezone)) throw badRequest('Unknown time zone');
  // Acceptance is only of the words the form showed: a page loaded before new
  // terms were published must be reloaded, not silently signed to the new ones.
  for (const doc of ACCEPTED_AT_SIGNUP) {
    if (input.acceptedLegal[doc as 'terms' | 'privacy'] !== LEGAL_VERSIONS[doc])
      throw badRequest('Our terms were just updated. Please reload the page and try again.');
  }
  if (await ownsASite(ctx.db, input.email)) {
    await requestLogin(ctx, input.email, input.language);
    return { orgId: null };
  }
  let orgId = '';
  const referral = { made: false };
  await createCustomer(ctx.db, {
    organizationName: input.organizationName,
    locationName: input.locationName,
    timezone: input.timezone,
    pack,
    setup: input.setup,
    owner: { name: input.name, email: input.email, language: input.language },
    then: async (tx, created) => {
      if (!created.ownerId) throw new Error('sign-up created no owner');
      orgId = created.orgId;
      await tx
        .insertInto('legal_acceptances')
        .values(
          ACCEPTED_AT_SIGNUP.map((document) => ({
            org_id: created.orgId,
            user_id: created.ownerId ?? '',
            document,
            version: LEGAL_VERSIONS[document],
          })),
        )
        .execute();
      await queueLoginLink(
        tx,
        ctx,
        {
          orgId: created.orgId,
          userId: created.ownerId,
          email: input.email,
          name: input.name,
          organizationName: input.organizationName,
        },
        'welcome_link',
        input.language,
      );
      await tx
        .insertInto('audit_log')
        .values({
          org_id: created.orgId,
          actor_type: 'user',
          actor_id: created.ownerId,
          action: 'organization.created',
          data: JSON.stringify({ pack: pack.id, packVersion: pack.version, setup: input.setup }),
        })
        .execute();
      // Give a month, get a month (decision 0098): in the same transaction.
      if (input.ref)
        referral.made =
          (await attributeReferral(
            tx,
            { orgId: created.orgId, ownerId: created.ownerId },
            input.ref,
          )) !== null;
    },
  });
  ctx.emailQueued();
  // The referrer's line, "Site signed up <date>": its own customer, so after commit.
  if (referral.made) await referralSignedUp(ctx.db, { orgId }, ctx.log ?? console);
  return { orgId };
}

/** Emails a sign-in link for every account this address has. Says nothing about whether there are any. */
/** Sign-in links one account can be sent in a window: a mailbox is not a megaphone. */
export const LOGIN_LINKS_PER_WINDOW = 3;
export const LOGIN_LINK_WINDOW = '15 minutes';

export async function requestLogin(
  ctx: AccountsContext,
  email: string,
  language: Language,
): Promise<void> {
  const { rows } = await sql<{ org_id: string; user_id: string; org_name: string }>`
    SELECT * FROM app.find_login_accounts(${email})`.execute(ctx.db);
  let queued = 0;
  for (const account of rows) {
    const sent = await withTenant(ctx.db, account.org_id, async (tx) => {
      // At most LOGIN_LINKS_PER_WINDOW links in LOGIN_LINK_WINDOW for one
      // account: past that, nothing is sent, and the answer is the same, so it
      // never tells whether an address has an account.
      const recent = await tx
        .selectFrom('login_tokens')
        .select((e) => e.fn.countAll<string>().as('n'))
        .where('user_id', '=', account.user_id)
        .where('created_at', '>', sql<Date>`now() - ${LOGIN_LINK_WINDOW}::interval`)
        .executeTakeFirstOrThrow();
      if (Number(recent.n) >= LOGIN_LINKS_PER_WINDOW) return false;
      const user = await tx
        .selectFrom('users')
        .select(['email', 'name'])
        .where('id', '=', account.user_id)
        .executeTakeFirstOrThrow();
      await queueLoginLink(
        tx,
        ctx,
        {
          orgId: account.org_id,
          userId: account.user_id,
          email: user.email,
          name: user.name,
          organizationName: account.org_name,
        },
        'login_link',
        language,
      );
      return true;
    });
    if (sent) queued += 1;
  }
  if (queued > 0) ctx.emailQueued();
}

const linkInvalid = () =>
  new HttpError(
    400,
    'link_invalid',
    'This sign-in link has expired or was already used. Request a new one.',
  );

/** Uses a sign-in link once and opens a session. Returns the session token for the cookie. */
export async function useLoginLink(
  db: Database,
  token: string,
  schedulingAvailable = false,
): Promise<{ sessionToken: string; info: StaffSession }> {
  const { rows } = await sql<{ org_id: string; user_id: string }>`
    SELECT * FROM app.resolve_login_token(${hashToken(token)})`.execute(db);
  const found = rows[0];
  if (!found) throw linkInvalid();
  return withTenant(db, found.org_id, async (tx) => {
    // Conditional on used_at IS NULL: two clicks racing each other cannot both win.
    const used = await tx
      .updateTable('login_tokens')
      .set({ used_at: new Date() })
      .where('token_hash', '=', hashToken(token))
      .where('used_at', 'is', null)
      .returning('user_id')
      .executeTakeFirst();
    if (!used) throw linkInvalid();
    const sessionToken = newToken();
    const session = await tx
      .insertInto('sessions')
      .values({
        org_id: found.org_id,
        user_id: used.user_id,
        token_hash: hashToken(sessionToken),
        expires_at: new Date(Date.now() + SESSION_DAYS * 86_400_000),
      })
      .returning('id')
      .executeTakeFirstOrThrow();
    await tx
      .insertInto('audit_log')
      .values({
        org_id: found.org_id,
        actor_type: 'user',
        actor_id: used.user_id,
        action: 'user.signed_in',
        subject_type: 'session',
        subject_id: session.id,
      })
      .execute();
    return { sessionToken, info: await sessionInfo(tx, used.user_id, schedulingAvailable) };
  });
}

export async function sessionInfo(
  tx: TenantTx,
  userId: string,
  schedulingAvailable = false,
): Promise<StaffSession> {
  const row = await tx
    .selectFrom('users as u')
    .innerJoin('organizations as o', 'o.id', 'u.org_id')
    .where('u.id', '=', userId)
    .select(['u.id', 'u.name', 'u.email', 'u.role', 'u.helper_until', 'o.name as org_name'])
    .executeTakeFirstOrThrow();
  const scoped = await scopedLocations(tx, {
    userId: row.id,
    role: row.role,
    helper: row.helper_until !== null,
  });
  return {
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      role: row.role as SessionInfo['user']['role'],
      locations: scoped
        ? { names: scoped.locations.map((l) => l.name), includesFirst: scoped.hasFirstLocation }
        : null,
    },
    organization: { name: row.org_name },
    scheduling: {
      available: schedulingAvailable,
      enabled: schedulingAvailable && (await orgTakesBookings(tx)),
    },
  };
}

export async function endSession(tx: TenantTx, sessionId: string, userId: string): Promise<void> {
  await tx
    .updateTable('sessions')
    .set({ revoked_at: new Date() })
    .where('id', '=', sessionId)
    .where('revoked_at', 'is', null)
    .execute();
  await tx
    .insertInto('audit_log')
    .values({
      org_id: sql<string>`app.current_org_id()`,
      actor_type: 'user',
      actor_id: userId,
      action: 'user.signed_out',
      subject_type: 'session',
      subject_id: sessionId,
    })
    .execute();
}
