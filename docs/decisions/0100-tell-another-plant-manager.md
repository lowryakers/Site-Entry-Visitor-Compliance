# 0100 "Tell another plant manager" once a site is set up

**Status: Proposed.** For the owner to accept. Builds on 0098 (referral
credits) and must merge after it.

**Changed by decision 0103:** the card is also held back while the owner's
testimonial prompt shows. The order is the G2 banner, then the testimonial
prompt, then this card. Everything else below stands.

**Problem:** The referral link (decision 0098) lives in Setup, Refer a plant,
which an owner opens rarely once the site is running. The moment an owner is
most likely to recommend Entrisa is just after it starts working for them: the
first visitor has signed in.

**Decided:**

- **Where and who.** One card on On site, the first screen, for owners and
  admins. Never staff, never the demo site. Both routes
  (`GET`/`POST /api/staff/share-prompt`) are `user` routes with
  `roles: ['owner', 'admin']`, so staff get 403; the POST is same-origin and
  rate limited like every change.
- **When.** The server decides (`sharePromptDecision`,
  `apps/api/src/domain/share-prompt.ts`), on each load of On site:
  - The site is set up: at least one row in `visits`. That is the same moment
    Getting Started goes away, so the two never show together; the page also
    mounts the card only once it knows the site has had a visitor.
  - One prompt at a time: while the G2 review banner (decision 0064) is
    showing to the owner, this card is held back. The review banner is
    unchanged and wins. An admin never sees the review banner, so for an admin
    the card is the only prompt. A later prompt on On site follows the same
    rule: one at a time, the older one wins.
  - Not dismissed for the organization.
- **What.** "Tell another plant manager", one line, and four controls:
  "Email" (a `mailto:` with no recipient, a subject and a body carrying the
  link: the person's own mail app opens, and Entrisa sends nothing and learns
  no address), "Share on LinkedIn" (LinkedIn's share URL with only the
  encoded link, in a new tab, `noopener`, announced as opening one), "Copy
  link" (shows the link to copy by hand if the clipboard refuses), and "Not
  now". Escape inside the card is "Not now"; focus then moves to the screen's
  title. The card sits in a polite `role="status"` region filled once. Strings
  in `staff-en.ts` and `staff-es.ts` (`tellAPlant.*`).
- **The link.** The site's referral link from 0098. Showing the card makes the
  site's code the first time, exactly as opening Setup, Refer a plant does.
- **Storage.** No new table: one column on 0098's `referral_codes`,
  `share_prompt_dismissed_at` (migration 0057), set once by "Not now". The
  code row always exists before the card can show. It is a preference, not
  evidence, so it is an ordinary column.
- **Audit.** `share_prompt.dismissed` (once per organization) and
  `share_prompt.shared` with `{ channel: 'email' | 'linkedin' | 'copy' }` on
  each click. These are staff actions; no visitor data and no recipient.
- **Sharing does not hide it.** Only "Not now" ends it, so an owner who wants
  to tell a second plant still has the card.

**Rejected:**

- Sending the email from Entrisa: we would hold a stranger's address without
  their consent, and it would read as marketing from us, not a recommendation
  from a peer.
- Showing it beside Getting Started: a new owner has one job, going live.
- A separate table for the prompt's state: `referral_codes` already has one
  row per organization and is needed for the link.
- Deriving "dismissed" from the audit log: it works, but an indexed column is
  plainer to read and to reason about.

**Open:** The Spanish copy needs a native speaker's read. Whether the card
should also step back after a share (today it stays until "Not now") is for
the owner to decide once there is data on clicks.
