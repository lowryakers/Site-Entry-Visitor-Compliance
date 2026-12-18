# 0091 A stop answer ends the sign-in at the questions screen

**Status: Accepted (owner, December 15, 2026).** No migration.

**Problem:** on a first visit the screening questions are on the details
screen, but the answers reached the site only with the final sign-in. A visitor
whose answer stops entry first uploaded their certificate and read and signed
every agreement, and only then was told not to enter. "Welcome back" and the
invite at the gate had the same gap whenever a document or an agreement was
still due after Sign in. The kiosk is the first-visit flow on a tablet.

**Decided (owner):**

- In all four flows (first visit at the QR poster, "Welcome back", the invite
  at the gate, the kiosk) a stop answer ends the sign-in when the visitor
  continues from the questions screen.
- The visitor can change any answer until they tap to continue. Tapping an
  answer does nothing on its own.
- On continuing with any stop answer the stop screen shows at once: don't
  enter, and contact your host or the front desk. No document, agreement,
  safety video, signature, photo or other step comes after it.
- Only "stopped" is recorded, never which question or which answer
  (decision 0021). The host gets the existing "stopped" notice; no new notice.
- The site decides, not the phone.

**How:**

- `POST /api/entry/:entryToken/screening` (access `entry`, rate-limited as
  sign-in, 30 a minute per address) runs the same `checkAnswers` as sign-in.
  A stop writes exactly what a stop at sign-in writes, through one shared
  function: one `visit.blocked` audit row and the host's `visitor_stopped`
  email. A pass writes nothing. It counts as a check-in started only when it
  stops (decision 0075); one that passes is counted when it signs in.
- The phone asks it as the visitor continues from the questions (Continue on
  the details, Sign in on "Welcome back" and at the invite gate), only when a
  question on screen can stop entry. With no answer from the site it stays on
  the questions with the site's fallback sentence (decision 0072), as for a
  failed sign-in.
- Sign-in still checks the answers itself: a phone that skips the check is
  stopped there, as before.
- The staff preview (decision 0057) and the pack preview (decision 0078) get
  the same check with nothing written (`/api/staff/preview/:id/screening`, and
  the public, database-free `/api/packs/:packId/preview/screening`).

**The stop screen:** the site's own message for the question (else the
default), then "Please contact your host or the front desk." (EN and ES). A
stop at the questions has no "Go back and change my answer": it ends the
sign-in. On a kiosk, Done starts afresh for the next person; on the demo and
the previews, "Try again" starts afresh so both outcomes can be seen. A stop at
the final sign-in (a missing document where the site requires one) keeps its
Back button, as before.

**Changed from before:** the `visit.blocked` row no longer holds the
question's key. Decision 0076 already kept it out of every query; the owner's
rule is that it is not stored at all. Rows written before stay as they are
(the audit log is append-only).

**Budgets (decision 0012):** unchanged. No new screen or action for a visitor
who passes; a stopped visitor takes fewer.

**Rejected:** deciding on the phone alone (the site must decide); stopping on
the tap of an answer (a mistaken tap must be fixable before Continue); moving
the questions to their own screen (one more screen in every budget).
