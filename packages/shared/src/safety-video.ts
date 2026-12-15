// The site's safety video (decision 0089). An owner uploads one MP4 a site,
// kept in the private bucket and played through short-lived signed links,
// with optional English and Spanish captions (WebVTT). A visitor watches it on
// the invite page before arriving, or at the gate while the site allows it.
import { z } from 'zod';
import { Language } from './content.ts';
import { UploadMode } from './uploads.ts';

/** The largest video, in bytes (200 MB), sent straight to the bucket. */
export const SAFETY_VIDEO_MAX_BYTES = 200 * 1024 * 1024;
/**
 * Without a bucket (development, tests, CI) the video travels inside the
 * request and is kept in Postgres: at most this (20 MB).
 */
export const SAFETY_VIDEO_INLINE_MAX_BYTES = 20 * 1024 * 1024;
/** The largest captions file (256 KB of WebVTT). */
export const CAPTIONS_MAX_BYTES = 256 * 1024;

/** What a visitor's page is told about the site's video, if it has one. */
export const SiteSafetyVideo = z.object({
  id: z.uuid(),
  version: z.number().int().min(1),
  /** "Visitors can also watch it at the gate". Off: only before arriving. */
  atGate: z.boolean(),
});
export type SiteSafetyVideo = z.infer<typeof SiteSafetyVideo>;

/** How to play it: a signed link that works for a short while, and the captions. */
export const SafetyVideoPlayback = z.object({
  videoId: z.uuid(),
  version: z.number().int().min(1),
  /** The bucket's signed GET, or (no bucket) this API's own path. */
  url: z.string().min(1),
  /** When the link stops working: the player asks for a new one and goes on from where it was. */
  expiresAt: z.iso.datetime({ offset: true }),
  /** This API's own paths, so the tracks are same-origin. */
  captions: z.array(z.object({ language: Language, url: z.string().min(1) })),
});
export type SafetyVideoPlayback = z.infer<typeof SafetyVideoPlayback>;

/** A watch from the invite page: the version the player played to the end. */
export const SafetyVideoWatchRequest = z.strictObject({ videoId: z.uuid() });
export type SafetyVideoWatchRequest = z.input<typeof SafetyVideoWatchRequest>;

export const SafetyVideoWatchResponse = z.object({
  videoId: z.uuid(),
  version: z.number().int().min(1),
  watchedAt: z.iso.datetime({ offset: true }),
});
export type SafetyVideoWatchResponse = z.infer<typeof SafetyVideoWatchResponse>;

/** How a visit's watch is shown on the record and in the audit packet. */
export const VisitVideoWatch = z.object({
  version: z.number().int().min(1),
  watchedAt: z.iso.datetime({ offset: true }),
  place: z.enum(['invite', 'gate']),
  /** Watched on an earlier visit, signed in with this same phone. */
  earlierVisit: z.boolean(),
});
export type VisitVideoWatch = z.infer<typeof VisitVideoWatch>;

// ── Staff ───────────────────────────────────────────────────────────────────

export const SafetyVideoSettings = z.object({
  video: z
    .object({
      id: z.uuid(),
      version: z.number().int().min(1),
      sizeBytes: z.number().int(),
      uploadedAt: z.iso.datetime({ offset: true }),
      captions: z.object({ en: z.boolean(), es: z.boolean() }),
    })
    .nullable(),
  atGate: z.boolean(),
  /** 'direct': the file goes to the bucket with a signed PUT; 'inline': inside the request. */
  uploads: UploadMode,
  /** The largest file this server takes, in bytes. */
  maxBytes: z.number().int(),
});
export type SafetyVideoSettings = z.infer<typeof SafetyVideoSettings>;

/** With the bucket on: where to send the MP4. The server works out its hash itself. */
export const SafetyVideoUploadRequest = z.strictObject({
  contentType: z.literal('video/mp4'),
  size: z.number().int().min(1).max(SAFETY_VIDEO_MAX_BYTES),
});
export type SafetyVideoUploadRequest = z.input<typeof SafetyVideoUploadRequest>;

export const SafetyVideoGateUpdate = z.strictObject({ atGate: z.boolean() });
export type SafetyVideoGateUpdate = z.input<typeof SafetyVideoGateUpdate>;

export const CaptionsParams = z.object({ language: Language });
