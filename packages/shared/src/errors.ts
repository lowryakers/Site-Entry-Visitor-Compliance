import { z } from 'zod';

// Every error the API returns has this shape, whatever produced it.
export const ErrorCode = z.enum([
  'invalid_request',
  'unauthorized',
  'not_found',
  // The agreement was re-issued while the visitor was reading it.
  'agreement_changed',
  // Signed in, but this request came from another site (cross-site request).
  'forbidden',
  // A sign-in link that has been used, has expired, or never existed.
  'link_invalid',
  // The site's subscription does not allow sign-in right now.
  'site_inactive',
  'rate_limited',
  // A site's visitors uploaded the day's most documents (the Dec 11 audit).
  'too_many_uploads',
  'demo_busy',
  // A booking's time was taken by someone else first (decision 0047).
  'slot_taken',
  // A booking's time had already begun when it was booked or moved to.
  'slot_started',
  // A booking's time no longer fits the site's rules (notice, hours, days ahead).
  'slot_unavailable',
  // The payment provider refused or failed; the details stay in the server's log.
  'billing_unavailable',
  // The file store did not answer in time where the site needs the document
  // before entry (decision 0058). Sent with Retry-After; try again shortly.
  'storage_unavailable',
  // A retry for a document upload the site already has (decision 0058): 409.
  'upload_received',
  // A pack update that is no longer the one shown: applied already, or newer (decision 0078).
  'pack_update_changed',
  // An invite link that was canceled, used, or is past the day after its date (decision 0088).
  'invite_ended',
  // A sign-in or sign-out kept with no signal for longer than the device keeps one (decisions 0090, 0094): 410.
  'offline_expired',
  // A visitor's pass link past 24 hours after its visit signed out, or one that never existed (decision 0130): 410, one answer for both.
  'pass_ended',
  // A booking resend key already used for other details, or more than 24 hours
  // ago (decision 0126): 409, with no booking and no links. Book again with a new key.
  'resend_conflict',
  // A kiosk sign-in whose id the server already has (decision 0090): 409. It was stored once.
  'already_received',
  // The site has a safety video this visitor has not watched, and they may
  // watch it at the gate now (decision 0089): 409.
  'video_needed',
  // The same, where the site does not show it at the gate: watch it on the
  // phone before arriving (from the invite), then sign in (decision 0089): 409.
  'video_before_arrival',
  'internal',
]);
export type ErrorCode = z.infer<typeof ErrorCode>;

export const ErrorResponse = z.object({
  error: z.object({
    code: ErrorCode,
    message: z.string(),
    /**
     * too_many_uploads only (decision 0048): whether the visitor may go on
     * without the file. False where the site blocks missing documents.
     */
    canContinue: z.boolean().optional(),
    /**
     * The request's id, as the server's log has it (decision 0085): the staff
     * app's Help email carries the last one, so support can find what failed.
     */
    id: z.string().max(40).optional(),
  }),
});
export type ErrorResponse = z.infer<typeof ErrorResponse>;
