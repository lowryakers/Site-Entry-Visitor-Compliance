// Contracts for sign-up, emailed sign-in links and sessions.
import { z } from 'zod';
import { Key, Language, LocalizedText, Setup } from './content.ts';
import { hasWebAddress, NO_LINKS_MESSAGE } from './rules.ts';
import { UploadMode } from './uploads.ts';

const email = z.string().trim().toLowerCase().max(254).pipe(z.email());

/** A name that may end up in an email: never with a web address in it. */
const noLinks = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((v) => !hasWebAddress(v), { error: NO_LINKS_MESSAGE });

/** An industry pack a new customer can choose. */
export const PackChoice = z.object({
  id: Key,
  name: LocalizedText,
  description: LocalizedText,
  /** Offers a lean setup: just the essential questions and agreements. */
  hasLean: z.boolean(),
});
export type PackChoice = z.infer<typeof PackChoice>;
export const PackChoices = z.array(PackChoice);

export const SignUpRequest = z.strictObject({
  organizationName: noLinks(200),
  locationName: noLinks(200),
  timezone: z.string().trim().min(1).max(64),
  packId: Key,
  setup: Setup,
  name: noLinks(120),
  email,
  language: Language,
  /**
   * The versions of the Terms and Privacy Policy the form showed. Starting the
   * trial accepts them; the server refuses versions that are no longer current.
   */
  acceptedLegal: z.strictObject({ terms: z.string().max(40), privacy: z.string().max(40) }),
  /** Optional mobile number; kept only with consent to one text (decision 0023). */
  phone: z.string().trim().max(32).optional(),
  smsConsent: z
    .strictObject({ granted: z.literal(true), textVersion: z.string().max(40) })
    .optional(),
  /**
   * The referral code from the link the person came by (?ref=, decision 0098).
   * Anything that is not a site's code is ignored: sign-up goes ahead as usual.
   */
  ref: z.string().max(32).optional(),
});
export type SignUpRequest = z.input<typeof SignUpRequest>;

export const LoginRequest = z.strictObject({ email, language: Language });
export type LoginRequest = z.input<typeof LoginRequest>;

/**
 * The answer to sign-up and to a sign-in request is always the same, whether or
 * not the email has an account: "check your email". Nobody can use these
 * endpoints to find out who is a customer.
 */
export const LinkSent = z.object({ sent: z.literal(true) });
export type LinkSent = z.infer<typeof LinkSent>;

export const ConsumeLinkRequest = z.strictObject({
  token: z.string().regex(/^[A-Za-z0-9_-]{16,64}$/),
});
export type ConsumeLinkRequest = z.input<typeof ConsumeLinkRequest>;

export const Role = z.enum(['owner', 'admin', 'staff']);
export type Role = z.infer<typeof Role>;

export const SessionInfo = z.object({
  user: z.object({
    /** Scopes what the staff app keeps on the phone to who is signed in (decision 0071). */
    id: z.uuid(),
    name: z.string(),
    email: z.string(),
    role: Role,
    /**
     * The locations this person may see, when they have some of a site's
     * locations (decision 0106): their names, oldest first, and whether the
     * site's first location (scheduling, invites, the kiosk) is one of them.
     * null: every location.
     */
    locations: z.object({ names: z.array(z.string()), includesFirst: z.boolean() }).nullable(),
  }),
  organization: z.object({ name: z.string() }),
  /** Booking (decision 0047): offered by this server, and switched on at a site of the org. */
  scheduling: z.object({ available: z.boolean(), enabled: z.boolean() }),
  /** How a late document's file is sent: to the bucket, or inside the request (decision 0058). */
  uploads: UploadMode,
  /** "Start from your current form" is offered here (on with ANTHROPIC_API_KEY, decision 0083). */
  paperFormDrafts: z.boolean(),
  /** AI reading of certificates and paper sheets is on here (decision 0108). Off: its buttons are hidden. */
  aiReading: z.boolean(),
  /** Whether this server can send a site's sign-ins to a webhook (decision 0077). */
  webhooks: z.boolean(),
  /** Whether this server can repeat host alerts in Slack, Teams or Google Chat (decision 0113). */
  chatAlerts: z.boolean(),
});
export type SessionInfo = z.infer<typeof SessionInfo>;

export const SignedOut = z.object({ signedOut: z.literal(true) });

// ── The site's team (decision 0022) ─────────────────────────────────────────

/** Someone who can sign in to the site's own screens. */
export const TeamMember = z.object({
  id: z.uuid(),
  name: z.string(),
  email: z.string(),
  role: Role,
  /** Invited but has not signed in yet. */
  invited: z.boolean(),
  /** The person looking at the list. */
  you: z.boolean(),
  /** Entrisa, invited by an owner to help (decision 0074): when its access ends. Else null. */
  helperUntil: z.iso.datetime({ offset: true }).nullable(),
  /**
   * The locations this person may see, oldest first, when they have some of
   * a site's locations (decision 0106). null: every location.
   */
  locations: z.array(z.object({ id: z.uuid(), name: z.string() })).nullable(),
});
export type TeamMember = z.infer<typeof TeamMember>;
export const Team = z.array(TeamMember);

/**
 * Which locations an admin or staff member may see (decision 0106): null for
 * every location (the default, and the one choice at a site with one), or
 * some of them, at least one.
 */
export const TeamLocations = z.array(z.uuid()).min(1).max(200).nullable();
export type TeamLocations = z.infer<typeof TeamLocations>;

export const TeamInvite = z.strictObject({
  name: noLinks(120),
  email,
  role: Role,
  /** The language of the invitation email. */
  language: Language,
  /** Left out: every location. */
  locations: TeamLocations.optional(),
});
export type TeamInvite = z.input<typeof TeamInvite>;

export const TeamRoleChange = z.strictObject({
  role: Role,
  /** Left out: unchanged. A new owner always has every location. */
  locations: TeamLocations.optional(),
});
export type TeamRoleChange = z.input<typeof TeamRoleChange>;
