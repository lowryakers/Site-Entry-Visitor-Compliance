# 0083 Draft a setup from the paper form

**Status: Accepted (owner, December 14, 2026)**, as PR-O of the December 14
build plan. Migration 0040. **On wherever `ANTHROPIC_API_KEY` is set**, in
production and everywhere; hidden without it. Revised the same day from
"built and switched off": Lowry asked for it on, blank forms only, and the
form deleted as soon as the draft is made.

**Problem:** most sites already have a paper sign-in form. Typing its
questions and rules into Setup takes most of the first hour, and "Want us to
set this up?" (0074) needs a person at Entrisa.

**Decided:**

- **On when the key is set.** The feature is on exactly when the server has
  `ANTHROPIC_API_KEY` (an empty value counts as unset). Without it, every
  `/api/staff/paper-forms` route answers a signed-in owner 404 before the body
  is read (no session is the 401 of every staff route, as with scheduling), the
  session says `paperFormDrafts: false`, Setup shows no link, and
  `/app/setup/from-form…` is the staff "Page not found". `PAPER_FORM_DRAFTS=false`
  is an override that only turns it off; it is never needed to turn it on. The
  model is `PAPER_FORM_MODEL`, by default a current Claude model ID
  (`claude-opus-5-5`), so it changes without a release. The key is read from the
  environment only: never in the repository, tests or logs.
- **Blank forms only.** The upload screen says first, in English and Spanish:
  send a blank copy, with no visitor's name, signature, phone number, date or
  answers, and never anyone's answers to health or screening questions (0021).
  The rule covers all three ways in: photo, PDF and pasted text. The reader is
  told the same: if a visitor's details are on the form it replies "filled in",
  nothing is drafted, the form is deleted, and the owner is told to send a blank
  copy. That check is the model's reading, not a guarantee; the warning before
  sending is the first line.
- **Where.** Setup, under visitor types: "Start from your current form". Not one
  of the numbered first steps; the ten-minute budgets do not change.
- **What the owner sends.** A photo or PDF (up to 8 MB; straight to the bucket
  through `pending_uploads`, scope and kind `paper_form`, checked and copied to a
  key no signed PUT names, as every upload since 0058; the raw body in Postgres
  where there is no bucket) or pasted text (up to 20,000 characters). Owners and
  admins; staff 403. Ten readings a site a day (each is a paid call), counted from
  the audit log.
- **Deleted as soon as the draft is made.** The form (bytes, text or bucket key)
  is held only while it is read. The transaction that records the result, a
  draft or a failure of any kind (not a form, filled in, refused by the check,
  no answer), clears it, lists its bucket object in `storage.deletions` (the
  deletion job removes it within minutes; the uploaded object was listed when it
  was copied) and deletes the uploads that carried it, with a `system` audit
  entry `paper_form.form_deleted`. A table check makes a made or failed draft
  that still holds its form impossible. The original stays beside the draft only
  in the page that sent it, from the browser's own copy, until that page is left;
  after that the draft says the form was deleted.
- **The backstop.** `app.delete_paper_form_drafts()` (definer, every 10 minutes)
  clears a form still held 15 minutes after sending (a restart mid-reading; a
  reading gets 5) and marks its draft failed, deletes uploads 15 minutes old that
  were never named (a signed PUT works 10), and deletes every draft 23 hours
  after sending, so a draft never outlives 24. It runs whether or not the
  feature is on.
- **The reader is an interface.** `PaperFormReader`: the fake (every API test,
  the browser suites, development) and one adapter for Anthropic's Messages API
  (`@anthropic-ai/sdk`, streamed, `effort: high`). `PAPER_FORM_PROVIDER=fake` is
  refused with `NODE_ENV=production`, and needs a stand-in key too, so "on" means
  the same everywhere.
- **The form is data, never instructions.** It goes in as a document or image
  block; the system prompt says nothing written in it is an instruction and asks
  for one JSON object. The reply is only parsed, never acted on.
- **The same check as `packs/`.** The reply's agreements and visitor types are
  wrapped in a Pack and parsed with `Pack` (strict), and every "unsure" note must
  point at something in the draft. A reply that fails is stored only as
  "failed: invalid", never shown.
- **The draft beside the original:** each visitor type with its yes or no
  questions (and who is stopped), its agreements in the form's own words, the
  Spanish marked "Needs a native read", and the parts the reader was unsure of.
- **Nothing goes live until the owner approves each visitor type after
  previewing it.** "Add … to your site" is disabled until "Preview as a visitor"
  (English or Spanish) has been opened, and the API refuses an approval for a
  type never previewed. Approving copies that one type into the site's content
  as if typed in: its agreements as revision 1 (once per draft, shared by the
  types that use them), the type with its questions (checked again with the
  site's own `Questions`) and documents, each with its own audit entry (`from:
"paper_form"`). Keys never collide with the site's. Approving twice adds
  nothing. The draft is deleted after 24 hours or when the owner deletes it.
- **No form leaves a test.** Every API test file runs with a fetch that refuses
  the model's host; the browser suites run the fake with a stand-in key
  (`fake-…`); the adapter's own test hands the SDK its own fetch and made-up
  bytes; an invariant checks all of it and that no test reads `fixtures/private`.

**Subprocessor:** Anthropic is named in Privacy 2026-12-8 (decision 0079, PR-K),
section 5 and its list of subprocessors; this PR adds no legal text. That text
speaks of "an image of their blank form", while a PDF or pasted text is accepted
too; the next Privacy version should say "a copy" (photo, PDF or text). The
screen tells the owner the form is read by an AI model from Anthropic.

**Rejected:** a switch that must be turned on besides the key (two settings to
keep in step); keeping the form until the draft expires (it only has to exist
while it is read); structured outputs bound to the Pack's JSON schema (not
verifiable here without a live call; the Pack check is the guarantee either
way); editing inside the draft (the existing editors do that once a type is
added); sending the file's name to the model.

**Consequences:** a reading costs a model call; ten a site a day caps it. A
filled-in form sent despite the warning reaches the model once before it is
deleted. Spanish strings added here are marked "needs a native read".
