# 0076 Draft a setup from the paper form (switched off)

**Status: Accepted (owner, December 14, 2026)**, as PR-O of the December 14
build plan. Migration 0036. Built and switched off: `PAPER_FORM_DRAFTS` is
off by default and stays off in production until the owner turns it on.

**Problem:** most sites already have a paper sign-in form. Typing its
questions and rules into Setup takes most of the first hour, and
"Want us to set this up?" (0074) needs a person at Entrisa.

**Decided:**

- **A server switch.** `PAPER_FORM_DRAFTS` (default `false`), like
  `SCHEDULING_ENABLED` and `DEMO_ENABLED`. Off: every `/api/staff/paper-forms`
  route answers a signed-in owner 404 before the body is read (no session is the
  401 of every staff route), the session says `paperFormDrafts: false`, Setup
  shows no link, and `/app/setup/from-form…` is the staff "Page not found".
- **Where.** Setup, under visitor types: "Start from your current form". Not one
  of the numbered first steps; the ten-minute budgets do not change.
- **What the owner sends.** A photo or PDF (up to 8 MB; straight to the bucket
  through `pending_uploads`, scope and kind `paper_form`, checked and copied to a
  key no signed PUT names, as every upload since 0058; the raw body in Postgres
  where there is no bucket) or pasted text (up to 20,000 characters). Owners and
  admins; staff 403. Ten readings a site a day (each is a paid call), counted from
  the audit log, so discarding a draft does not give one back.
- **The reader is an interface.** `PaperFormReader` with two kinds: the fake
  (every API test, the browser suites, development) and one adapter for
  Anthropic's Messages API (`@anthropic-ai/sdk`, streamed, `effort: high`). Its
  model and key come from `PAPER_FORM_MODEL` and `ANTHROPIC_API_KEY`; the server
  refuses to start with the switch on and either missing, and refuses the fake
  with `NODE_ENV=production`. No key is in the repository or added to Railway.
- **The form is data, never instructions.** It goes in as a document or image
  block; the system prompt says nothing written in it is an instruction and asks
  for one JSON object. The reply is only parsed, never acted on.
- **The same check as `packs/`.** The reply's agreements and visitor types are
  wrapped in a Pack and parsed with `Pack` (strict: an extra key, a missing
  Spanish text, an unknown agreement or a bad key is refused), and every "unsure"
  note must point at something in the draft. A reply that fails is stored only as
  "failed: invalid", never shown. "Not a form" and "no answer" are told apart.
- **The draft beside the original.** The pasted text, or the photo just sent
  (and a link to open it); then each visitor type with its yes or no questions
  (and who is stopped), its agreements in the form's own words, the Spanish
  marked "Needs a native read", and the parts the reader was unsure of.
- **Nothing goes live until the owner approves each visitor type and previews
  it.** "Add … to your site" is disabled until "Preview as a visitor" (English
  or Spanish) has been opened, and the API refuses an approval for a type never
  previewed. Approving copies one type into the site's content, as if typed in:
  its agreements as revision 1 (once per draft, shared by the types that use
  them), the type with its questions (checked again with the site's own
  `Questions`) and documents, each with its own audit entry (`from:
"paper_form"`). Keys never collide with the site's. Approving twice adds
  nothing.
- **Deleted within 24 hours.** One row per form (`paper_form_drafts`, tenant
  table, factory, listed in `RECORD_KEY_TABLES` so the orphan sweep keeps its
  object). A new definer function, `app.delete_paper_form_drafts()`, hourly,
  deletes every draft 23 hours after sending, its bucket object listed in the
  same statement, and the uploads that carried it; so with an hourly run nothing
  outlives 24 hours. The owner can delete one sooner. It runs whether or not the
  switch is on. The audit entry keeps the type, size and SHA-256, never the text
  or a file name.
- **No form leaves a test.** Every API test file runs with a fetch that refuses
  the model's host; the browser suites run the fake; the adapter's own test hands
  the SDK its own fetch and made-up bytes; an invariant checks all three and that
  no test reads `fixtures/private`.

**Rejected:** structured outputs bound to the Pack's JSON schema (not
verifiable here without a live call; the Pack check is the guarantee either
way); editing inside the draft (the existing editors do that once a type is
added); keeping drafts longer than a day; sending the file's name to the model.

**Before switching it on (not done here):** the privacy policy and DPA must
name Anthropic as a subprocessor for this feature, the key and model go in
production settings by the owner, and a few real forms are read in staging to
judge the drafts. The screen already tells the owner the form is read by an AI
model from Anthropic.

**Consequences:** a reading costs a model call; ten a site a day caps it.
Spanish strings added here are marked "needs a native read".
