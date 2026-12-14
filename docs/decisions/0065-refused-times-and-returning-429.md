# 0065 A refused booking time says why; "too many requests" is never "nothing covered"

**Status: Accepted** (Lowry, Dec 14, after the Android flakes of PR #91 showed both).

Amends decisions 0047 (scheduling) and 0035 (returning visitors). It does not
replace them.

## 1. A booking time the site will not book

**Problem:** every refused start answered `409 slot_taken`, "That time was just
taken. Pick another." A carrier who chose 9:30 at 9:29 and pressed Book at
9:30:05 was told someone had taken it. Nobody had. The time had begun.

**Decided:** the server says which of three it is, worked out in the site's
time zone by `refusal()` in `apps/api/src/domain/slots.ts`. The same function
decides which times are offered, so the two never disagree. All three are 409:

| Code               | When                                                                                                                                    | Booker sees                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `slot_started`     | the start is now or past                                                                                                                | "That time has already started. Please pick a later time." |
| `slot_unavailable` | it no longer fits the site's rules: inside the minimum notice, outside the hours, off the half-hour grid, or past the two weeks offered | "That time is no longer available. Pick another."          |
| `slot_taken`       | every door is held by other bookings                                                                                                    | "That time was just taken. Pick another." (unchanged)      |

Booking and rescheduling both use it. In both, the page shows the times again.

`slot_unavailable` was not asked for. Without it, a time that just fell inside
the notice window, or one an owner closed while a carrier was booking, would
still say "taken", which is the thing this record removes.

## 2. "Too many requests" on the returning check

**Problem:** a returning visitor's phone asks `POST /api/entry/:token/returning`
what it already signed. Any failure was read as "nothing covered", so a 429
sent the visitor to re-sign. The check was limited to 30 a minute per address,
and a crew on one site's Wi-Fi shares an address.

**Decided:**

- **Client.** A 429 is not an answer. The phone waits for `Retry-After`, cut
  to 8 seconds since the visitor is watching, or else 1, 2 and then 4 seconds.
  It asks again, up to three more times, showing "Checking your records…".
  If it is still limited, it says "We couldn't check your signed agreements
  right now. Please wait a moment and try again." with Try again and Back. It
  never falls through to the agreements. Other failures (no connection, a
  server error) still cover nothing, as before: re-signing is the safe side.
- **Server.**

  | Limit                                                                | Before    | After      |
  | -------------------------------------------------------------------- | --------- | ---------- |
  | Per address (`RETURNING_PER_ADDRESS`)                                | 30/minute | 300/minute |
  | Per phone: address + returning token, hashed (`RETURNING_PER_PHONE`) | none      | 10/minute  |
  - **Why 300 per address:** that admits a crew of well over a hundred at
    shift change.
  - **Why it still bounds bulk guessing:** a token is 16 to 64 random
    characters and covers nothing without its own email.
  - **What the per-phone limit is for:** one phone stuck in a loop waits, and
    the phones around it do not. It answers 429 with `Retry-After`.

**Rejected:** keying on the token alone. A caller chooses its own token, so
without the address it gives no ceiling at all.
