// The site's safety video (decision 0089): one MP4 a site, its captions, the
// "at the gate" switch, short-lived playback links, and the watches.
//
// A watch counts only for the video's current version. It is recorded:
//   - on the invite page, when its player played the video to the end without
//     skipping ahead (invite_video_watches);
//   - with the visit at sign-in (visit_video_watches), from a watch at the gate
//     just now, the invite's watch, or an earlier visit's watch made with the
//     same phone (its returning token, decision 0035). The phone says only
//     "watched now"; every earlier watch is looked up here, never trusted.
import type {
  Language,
  VideoTicket,
  VideoTicketPage,
  VideoTicketStatus,
  SafetyVideoPlayback,
  SafetyVideoSettings,
  SafetyVideoWatchResponse,
  SiteSafetyVideo,
  VisitVideoWatch,
} from '@app/shared';
import {
  CAPTIONS_MAX_BYTES,
  SAFETY_VIDEO_INLINE_MAX_BYTES,
  SAFETY_VIDEO_MAX_BYTES,
} from '@app/shared';
import { sql } from 'kysely';
import type { TenantTx } from '../db/tenant.ts';
import { badRequest, HttpError } from '../http/http-error.ts';
import { retireUploadedObject } from '../storage/retire.ts';
import { hashToken, newToken } from './tokens.ts';
import type { Storage } from '../storage/types.ts';

/** A playback link works this long (20 minutes); the player asks for a new one after. */
export const PLAYBACK_TTL_SECONDS = 20 * 60;

/**
 * Copying and hashing a large object in the bucket takes time in proportion
 * to its size: 5 seconds plus a second for every 4 MB (200 MB: 55 s). Used
 * only for the owner's video upload, never on a visitor's path.
 */
export const LARGE_OBJECT_BYTES_PER_SECOND = 4 * 1024 * 1024;
export const largeObjectBudgetMs = (size: number) =>
  5_000 + Math.ceil((size / LARGE_OBJECT_BYTES_PER_SECOND) * 1000);

/** The largest video this server takes: the bucket's, or the smaller inline one. */
export const videoMaxBytes = (storage: Pick<Storage, 'mode'>) =>
  storage.mode === 'direct' ? SAFETY_VIDEO_MAX_BYTES : SAFETY_VIDEO_INLINE_MAX_BYTES;

// An MP4's first box is "ftyp", naming its brands. QuickTime ('qt  ') is not
// MP4 and does not play everywhere: refused.
const MP4_BRANDS = new Set([
  'isom',
  'iso2',
  'iso3',
  'iso4',
  'iso5',
  'iso6',
  'mp41',
  'mp42',
  'avc1',
  'M4V ',
  'M4A ',
  'dash',
  'mmp4',
  'MSNV',
]);

/** Whether these first bytes are an MP4's: an ftyp box naming an MP4 brand. */
export function isMp4(first: Buffer): boolean {
  if (first.length < 16 || first.toString('latin1', 4, 8) !== 'ftyp') return false;
  const boxSize = first.readUInt32BE(0);
  if (boxSize < 16 || boxSize > 4096) return false;
  const brands = [first.toString('latin1', 8, 12)];
  for (let at = 16; at + 4 <= Math.min(boxSize, first.length); at += 4)
    brands.push(first.toString('latin1', at, at + 4));
  return brands.some((b) => MP4_BRANDS.has(b));
}

// ── The site's video ────────────────────────────────────────────────────────

export interface CurrentVideo {
  id: string;
  version: number;
  storage_key: string | null;
  size_bytes: number;
  created_at: Date;
  has_en: boolean;
  has_es: boolean;
}

/**
 * The location the site's video and its "at the gate" switch are kept with:
 * the site's first location, which Setup manages (decision 0089). They apply
 * at every location (decision 0095), so a visitor at any location is asked
 * for the same video, under the same switch, and a watch of it counts
 * wherever it was made.
 */
async function videoHome(tx: TenantTx, at: string): Promise<string> {
  const home = await tx
    .selectFrom('locations')
    .select('id')
    .where('org_id', '=', (eb) => eb.selectFrom('locations').select('org_id').where('id', '=', at))
    .orderBy('created_at')
    .orderBy('id')
    .executeTakeFirstOrThrow();
  return home.id;
}

async function currentRow(tx: TenantTx, locationId: string): Promise<CurrentVideo | undefined> {
  const home = await videoHome(tx, locationId);
  return tx
    .selectFrom('safety_videos')
    .select([
      'id',
      'version',
      'storage_key',
      'size_bytes',
      'created_at',
      sql<boolean>`captions_en IS NOT NULL`.as('has_en'),
      sql<boolean>`captions_es IS NOT NULL`.as('has_es'),
    ])
    .where('location_id', '=', home)
    .where('replaced_at', 'is', null)
    .executeTakeFirst();
}

async function atGate(tx: TenantTx, locationId: string): Promise<boolean> {
  const row = await tx
    .selectFrom('locations')
    .select('video_at_gate')
    .where('id', '=', await videoHome(tx, locationId))
    .executeTakeFirstOrThrow();
  return row.video_at_gate;
}

/** What a visitor's page is told: the current video and the switch, or null. */
export async function siteSafetyVideo(
  tx: TenantTx,
  locationId: string,
): Promise<SiteSafetyVideo | null> {
  const video = await currentRow(tx, locationId);
  if (!video) return null;
  return { id: video.id, version: video.version, atGate: await atGate(tx, locationId) };
}

export async function videoSettings(
  tx: TenantTx,
  locationId: string,
  storage: Pick<Storage, 'mode'>,
): Promise<SafetyVideoSettings> {
  const video = await currentRow(tx, locationId);
  return {
    video: video
      ? {
          id: video.id,
          version: video.version,
          sizeBytes: video.size_bytes,
          uploadedAt: video.created_at.toISOString(),
          captions: { en: video.has_en, es: video.has_es },
        }
      : null,
    atGate: await atGate(tx, locationId),
    uploads: storage.mode,
    maxBytes: videoMaxBytes(storage),
  };
}

async function audit(
  tx: TenantTx,
  who: { orgId: string; userId: string },
  action: string,
  subjectId: string,
  data: object,
) {
  await tx
    .insertInto('audit_log')
    .values({
      org_id: who.orgId,
      actor_type: 'user',
      actor_id: who.userId,
      action,
      subject_type: 'safety_video',
      subject_id: subjectId,
      data: JSON.stringify(data),
    })
    .execute();
}

/** The current video stops being current: its file is listed for deletion, its row kept. */
async function retireCurrent(tx: TenantTx, locationId: string): Promise<CurrentVideo | null> {
  const current = await currentRow(tx, locationId);
  if (!current) return null;
  await tx
    .updateTable('safety_videos')
    .set({
      replaced_at: new Date(),
      storage_key: null,
      data: null,
      captions_en: null,
      captions_es: null,
    })
    .where('id', '=', current.id)
    .execute();
  if (current.storage_key) await retireUploadedObject(tx, current.storage_key);
  return current;
}

/**
 * A new version: the next number for the site, the earlier one replaced (its
 * watches stop counting, its captions go). The site's row is locked first, so
 * two uploads at once number one after the other.
 */
export async function recordVideo(
  tx: TenantTx,
  who: { orgId: string; userId: string; locationId: string },
  file: { sizeBytes: number; sha256: string } & (
    { storageKey: string; data?: undefined } | { data: Buffer; storageKey?: undefined }
  ),
): Promise<{ id: string; version: number }> {
  await tx
    .selectFrom('locations')
    .select('id')
    .where('id', '=', who.locationId)
    .forUpdate()
    .executeTakeFirstOrThrow();
  const replaced = await retireCurrent(tx, who.locationId);
  const last = await tx
    .selectFrom('safety_videos')
    .select(sql<number>`coalesce(max(version), 0)::int`.as('n'))
    .where('location_id', '=', who.locationId)
    .executeTakeFirstOrThrow();
  const row = await tx
    .insertInto('safety_videos')
    .values({
      org_id: who.orgId,
      location_id: who.locationId,
      version: last.n + 1,
      content_type: 'video/mp4',
      size_bytes: file.sizeBytes,
      sha256: file.sha256,
      storage_key: file.storageKey ?? null,
      data: file.data ?? null,
      uploaded_by: who.userId,
    })
    .returning(['id', 'version'])
    .executeTakeFirstOrThrow();
  await audit(tx, who, 'safety_video.uploaded', row.id, {
    version: row.version,
    sizeBytes: file.sizeBytes,
    sha256: file.sha256,
    ...(replaced ? { replacedVersion: replaced.version } : {}),
  });
  return row;
}

/** No video any more: visitors are no longer asked to watch one. */
export async function removeVideo(
  tx: TenantTx,
  who: { orgId: string; userId: string; locationId: string },
): Promise<void> {
  const removed = await retireCurrent(tx, who.locationId);
  if (removed)
    await audit(tx, who, 'safety_video.removed', removed.id, { version: removed.version });
}

export async function setAtGate(
  tx: TenantTx,
  who: { orgId: string; userId: string; locationId: string },
  on: boolean,
): Promise<void> {
  await tx
    .updateTable('locations')
    .set({ video_at_gate: on })
    .where('id', '=', who.locationId)
    .execute();
  await audit(tx, who, 'safety_video.at_gate', who.locationId, { atGate: on });
}

/**
 * WebVTT as sent: UTF-8 text starting with "WEBVTT" (after an optional byte
 * order mark), at most 256 KB, no NUL. The browser draws cue text as text,
 * never as a page.
 */
export function checkCaptions(body: Buffer): string {
  if (body.length < 6 || body.length > CAPTIONS_MAX_BYTES)
    throw badRequest('Send a captions file (.vtt) of at most 256 KB');
  const text = new TextDecoder('utf-8', { fatal: false }).decode(body).replace(/^\uFEFF/, '');
  if (text.includes('\uFFFD') || text.includes('\u0000') || !/^WEBVTT(?:[ \t\r\n]|$)/.test(text))
    throw badRequest('Send a captions file (.vtt): it starts with WEBVTT');
  return text;
}

export async function setCaptions(
  tx: TenantTx,
  who: { orgId: string; userId: string; locationId: string },
  language: Language,
  text: string | null,
): Promise<void> {
  const current = await currentRow(tx, who.locationId);
  if (!current) throw badRequest('Add the video first, then its captions');
  await tx
    .updateTable('safety_videos')
    .set(language === 'es' ? { captions_es: text } : { captions_en: text })
    .where('id', '=', current.id)
    .execute();
  await audit(
    tx,
    who,
    text ? 'safety_video.captions_added' : 'safety_video.captions_removed',
    current.id,
    {
      version: current.version,
      language,
    },
  );
}

// ── Playing it ──────────────────────────────────────────────────────────────

/** What a playback link is made from: read in the transaction, signed after it. */
export interface PlaybackSource {
  id: string;
  version: number;
  storageKey: string | null;
  captions: Language[];
}

export async function playbackSource(
  tx: TenantTx,
  locationId: string,
): Promise<PlaybackSource | null> {
  const video = await currentRow(tx, locationId);
  if (!video) return null;
  return {
    id: video.id,
    version: video.version,
    storageKey: video.storage_key,
    captions: [...(video.has_en ? ['en' as const] : []), ...(video.has_es ? ['es' as const] : [])],
  };
}

/**
 * After the transaction: the bucket's signed GET for PLAYBACK_TTL_SECONDS,
 * served as video/mp4, inline, never cached. Without a bucket the file comes
 * from this API's own path (development, tests and CI only).
 */
export async function playbackFor(
  storage: Storage,
  source: PlaybackSource,
  paths: { file: string; captions: (language: Language) => string },
  now = new Date(),
): Promise<SafetyVideoPlayback> {
  let url: string;
  if (source.storageKey) {
    try {
      url = await storage.presignGet(
        source.storageKey,
        { contentType: 'video/mp4', filename: `safety-video-v${String(source.version)}.mp4` },
        PLAYBACK_TTL_SECONDS,
      );
    } catch {
      throw new HttpError(
        503,
        'storage_unavailable',
        'The video is unavailable right now. Try again in a minute.',
      );
    }
  } else url = paths.file;
  return {
    videoId: source.id,
    version: source.version,
    url,
    expiresAt: new Date(now.getTime() + PLAYBACK_TTL_SECONDS * 1000).toISOString(),
    captions: source.captions.map((language) => ({ language, url: paths.captions(language) })),
  };
}

/** Without a bucket: the stored bytes' length, and one range of them read in SQL. */
export async function inlineVideoSize(tx: TenantTx, locationId: string): Promise<number | null> {
  const row = await tx
    .selectFrom('safety_videos')
    .select(sql<number>`octet_length(data)`.as('n'))
    .where('location_id', '=', await videoHome(tx, locationId))
    .where('replaced_at', 'is', null)
    .where('data', 'is not', null)
    .executeTakeFirst();
  return row?.n ?? null;
}

export async function inlineVideoRange(
  tx: TenantTx,
  locationId: string,
  start: number,
  end: number,
): Promise<Buffer> {
  const row = await tx
    .selectFrom('safety_videos')
    .select(sql<Buffer>`substring(data from ${start + 1} for ${end - start + 1})`.as('part'))
    .where('location_id', '=', await videoHome(tx, locationId))
    .where('replaced_at', 'is', null)
    .executeTakeFirstOrThrow();
  return row.part;
}

export async function captionsText(
  tx: TenantTx,
  locationId: string,
  language: Language,
): Promise<string | null> {
  const row = await tx
    .selectFrom('safety_videos')
    .select(['captions_en', 'captions_es'])
    .where('location_id', '=', await videoHome(tx, locationId))
    .where('replaced_at', 'is', null)
    .executeTakeFirst();
  return (language === 'es' ? row?.captions_es : row?.captions_en) ?? null;
}

// ── Watches ─────────────────────────────────────────────────────────────────

const REPLACED = () =>
  new HttpError(409, 'video_needed', 'The safety video was replaced. Please watch the new one.');

/** An invite's watch of the site's current video: recorded once, then the same answer. */
export async function recordInviteWatch(
  tx: TenantTx,
  invite: { orgId: string; inviteId: string; locationId: string },
  videoId: string,
): Promise<SafetyVideoWatchResponse> {
  const video = await currentRow(tx, invite.locationId);
  if (video?.id !== videoId) throw REPLACED();
  await tx
    .insertInto('invite_video_watches')
    .values({
      org_id: invite.orgId,
      invite_id: invite.inviteId,
      video_id: video.id,
      video_version: video.version,
    })
    .onConflict((oc) => oc.columns(['invite_id', 'video_id']).doNothing())
    .execute();
  const row = await tx
    .selectFrom('invite_video_watches')
    .select(['video_id', 'video_version', 'watched_at'])
    .where('invite_id', '=', invite.inviteId)
    .where('video_id', '=', video.id)
    .executeTakeFirstOrThrow();
  return {
    videoId: row.video_id,
    version: row.video_version,
    watchedAt: row.watched_at.toISOString(),
  };
}

/** Whether this invite watched the site's current video. */
export async function inviteWatchedCurrent(
  tx: TenantTx,
  inviteId: string,
  locationId: string,
): Promise<boolean> {
  const video = await currentRow(tx, locationId);
  if (!video) return false;
  const row = await tx
    .selectFrom('invite_video_watches')
    .select('id')
    .where('invite_id', '=', inviteId)
    .where('video_id', '=', video.id)
    .executeTakeFirst();
  return row !== undefined;
}

export interface WatchToRecord {
  videoId: string;
  version: number;
  watchedAt: Date;
  place: 'invite' | 'gate' | 'phone';
  earlierVisit: boolean;
  /** The ticket it came from (watched on the visitor's phone): taken with the visit. */
  ticketId?: string;
}

/**
 * At sign-in, before the visit is written: the watch that covers it, or a
 * refusal. Null when the site has no video. In order: watched at the gate now
 * (where the site allows it), the invite's watch, an earlier visit's watch
 * made with this phone. Each must be of the current video: a replaced one
 * counts for nothing.
 */
export async function watchForSignIn(
  tx: TenantTx,
  locationId: string,
  given: {
    watchedNow: string | undefined;
    inviteId: string | null;
    /** A watch ticket's token: watched on the visitor's own phone from the gate's code. */
    ticket?: string | undefined;
    returningTokenId: string | null;
  },
): Promise<WatchToRecord | null> {
  const video = await currentRow(tx, locationId);
  if (!video) return null;
  const gate = await atGate(tx, locationId);
  const base = { videoId: video.id, version: video.version };
  if (given.watchedNow === video.id && gate) {
    // Just now: the transaction's own time, as the visit's.
    const { rows } = await sql<{ now: Date }>`SELECT now() AS now`.execute(tx);
    return { ...base, watchedAt: rows[0]?.now ?? new Date(), place: 'gate', earlierVisit: false };
  }
  if (given.inviteId) {
    const row = await tx
      .selectFrom('invite_video_watches')
      .select('watched_at')
      .where('invite_id', '=', given.inviteId)
      .where('video_id', '=', video.id)
      .executeTakeFirst();
    if (row) return { ...base, watchedAt: row.watched_at, place: 'invite', earlierVisit: false };
  }
  if (given.ticket) {
    // This site's ticket, watched to the end for the current version, made
    // in the last two hours, and not taken by another sign-in yet. Locked, so
    // two sign-ins at once take it once.
    const row = await tx
      .selectFrom('video_watch_tickets')
      .select(['id', 'watched_at'])
      .where('token_hash', '=', hashToken(given.ticket))
      .where('location_id', '=', locationId)
      .where('video_id', '=', video.id)
      .where('watched_at', 'is not', null)
      .where('used_at', 'is', null)
      .where(sql<boolean>`created_at > now() - ${TICKET_SIGN_IN_HOURS} * interval '1 hour'`)
      .forUpdate()
      .executeTakeFirst();
    if (row?.watched_at)
      return {
        ...base,
        watchedAt: row.watched_at,
        place: 'phone',
        earlierVisit: false,
        ticketId: row.id,
      };
  }
  if (given.returningTokenId) {
    const row = await tx
      .selectFrom('visit_video_watches as w')
      .innerJoin('visits as v', (j) =>
        j.onRef('v.id', '=', 'w.visit_id').onRef('v.org_id', '=', 'w.org_id'),
      )
      .select(['w.watched_at', 'w.place'])
      .where('w.video_id', '=', video.id)
      .where('v.returning_token_id', '=', given.returningTokenId)
      .orderBy('w.created_at', 'desc')
      .executeTakeFirst();
    if (row)
      return {
        ...base,
        watchedAt: row.watched_at,
        place: row.place as 'invite' | 'gate' | 'phone',
        earlierVisit: true,
      };
  }
  if (gate) throw new HttpError(409, 'video_needed', 'Please watch the site’s safety video first.');
  throw new HttpError(
    409,
    'video_before_arrival',
    'This site asks visitors to watch its safety video on their phone before signing in.',
  );
}

export async function recordVisitWatch(
  tx: TenantTx,
  orgId: string,
  visitId: string,
  w: WatchToRecord,
): Promise<void> {
  await tx
    .insertInto('visit_video_watches')
    .values({
      org_id: orgId,
      visit_id: visitId,
      video_id: w.videoId,
      video_version: w.version,
      watched_at: w.watchedAt,
      place: w.place,
      earlier_visit: w.earlierVisit,
    })
    .execute();
  if (w.ticketId)
    await tx
      .updateTable('video_watch_tickets')
      .set({ used_at: sql<Date>`now()`, visit_id: visitId })
      .where('id', '=', w.ticketId)
      .execute();
}

/** A visit's watch, as the record and the audit packet show it. */
export async function visitWatch(tx: TenantTx, visitId: string): Promise<VisitVideoWatch | null> {
  const row = await tx
    .selectFrom('visit_video_watches')
    .select(['video_version', 'watched_at', 'place', 'earlier_visit'])
    .where('visit_id', '=', visitId)
    .executeTakeFirst();
  return row
    ? {
        version: row.video_version,
        watchedAt: row.watched_at.toISOString(),
        place: row.place as WatchToRecord['place'],
        earlierVisit: row.earlier_visit,
      }
    : null;
}

/** Several visits' watches at once (the visit log, exports, the packet). */
export async function visitWatches(
  tx: TenantTx,
  visitIds: string[],
): Promise<Map<string, VisitVideoWatch>> {
  if (!visitIds.length) return new Map();
  const rows = await tx
    .selectFrom('visit_video_watches')
    .select(['visit_id', 'video_version', 'watched_at', 'place', 'earlier_visit'])
    .where('visit_id', 'in', visitIds)
    .execute();
  return new Map(
    rows.map((r) => [
      r.visit_id,
      {
        version: r.video_version,
        watchedAt: r.watched_at.toISOString(),
        place: r.place as WatchToRecord['place'],
        earlierVisit: r.earlier_visit,
      },
    ]),
  );
}

// ── Watching it on one's own phone, from the gate's code ────────────────────

/** A ticket's link works this long to watch; a watched one this long to sign in with. */
export const TICKET_WATCH_HOURS = 1;
export const TICKET_SIGN_IN_HOURS = 2;

/** The gate's code: a new ticket for the site's current video, at this entry point. */
export async function createTicket(
  tx: TenantTx,
  entry: { orgId: string; locationId: string; entryPointId: string },
): Promise<VideoTicket> {
  const video = await currentRow(tx, entry.locationId);
  if (!video) throw new HttpError(404, 'not_found', 'This site has no safety video');
  const token = newToken();
  const row = await tx
    .insertInto('video_watch_tickets')
    .values({
      org_id: entry.orgId,
      location_id: entry.locationId,
      entry_point_id: entry.entryPointId,
      video_id: video.id,
      token_hash: hashToken(token),
    })
    .returning('created_at')
    .executeTakeFirstOrThrow();
  return {
    token,
    expiresAt: new Date(row.created_at.getTime() + TICKET_WATCH_HOURS * 3_600_000).toISOString(),
  };
}

/** The gate asks about its own ticket: anything else (another site's, unknown) has ended. */
export async function ticketStatus(
  tx: TenantTx,
  locationId: string,
  token: string,
): Promise<VideoTicketStatus> {
  const row = await tx
    .selectFrom('video_watch_tickets')
    .select([
      'video_id',
      'watched_at',
      'used_at',
      sql<boolean>`created_at > now() - ${TICKET_WATCH_HOURS} * interval '1 hour'`.as('open'),
    ])
    .where('token_hash', '=', hashToken(token))
    .where('location_id', '=', locationId)
    .executeTakeFirst();
  const video = await currentRow(tx, locationId);
  if (!row || row.used_at || row.video_id !== video?.id) return { state: 'ended' };
  if (row.watched_at) return { state: 'watched' };
  return { state: row.open ? 'waiting' : 'ended' };
}

async function ticketRow(tx: TenantTx, ticketId: string) {
  return tx
    .selectFrom('video_watch_tickets')
    .select(['id', 'org_id', 'location_id', 'video_id', 'watched_at', 'used_at'])
    .select(sql<boolean>`created_at > now() - ${TICKET_WATCH_HOURS} * interval '1 hour'`.as('open'))
    .where('id', '=', ticketId)
    .executeTakeFirstOrThrow();
}

/** The page the link opens: the site's name and its video, while the ticket is open. */
export async function ticketPage(
  tx: TenantTx,
  ticketId: string,
  brandColor: string | null,
): Promise<VideoTicketPage> {
  const t = await ticketRow(tx, ticketId);
  const site = await tx
    .selectFrom('locations as l')
    .innerJoin('organizations as o', 'o.id', 'l.org_id')
    .select(['o.name as organizationName', 'l.name as locationName'])
    .where('l.id', '=', t.location_id)
    .executeTakeFirstOrThrow();
  const video = await siteSafetyVideo(tx, t.location_id);
  const current = video?.id === t.video_id;
  return {
    state: t.watched_at && current ? 'watched' : t.open && current && !t.used_at ? 'open' : 'ended',
    site: { ...site, brandColor },
    safetyVideo: current ? video : null,
  };
}

/** The ticket's location, for its playback links, while it is open to watch. */
export async function openTicketLocation(tx: TenantTx, ticketId: string): Promise<string> {
  const t = await ticketRow(tx, ticketId);
  if (!t.open || t.used_at) throw TICKET_ENDED();
  return t.location_id;
}

const TICKET_ENDED = () =>
  new HttpError(410, 'link_invalid', 'This link has ended. Get a new code at the gate.');

/** Played to the end on the visitor's phone: the ticket is watched, once. */
export async function recordTicketWatch(
  tx: TenantTx,
  ticketId: string,
  videoId: string,
): Promise<VideoTicketStatus> {
  const t = await ticketRow(tx, ticketId);
  if (!t.open || t.used_at) throw TICKET_ENDED();
  const video = await currentRow(tx, t.location_id);
  if (video?.id !== videoId || t.video_id !== videoId) throw REPLACED();
  await tx
    .updateTable('video_watch_tickets')
    .set({ watched_at: sql<Date>`coalesce(watched_at, now())` })
    .where('id', '=', ticketId)
    .execute();
  return { state: 'watched' };
}
