# 0072 Setup help: lists, Entrisa as helper, and "Want us to set this up?"

**Status: Accepted (owner, December 14, 2026)**, as PR-F of the December 14
build plan. Migration 0033.

**Problem:** a new site with 30 hosts and a paper sign-in form spends its first
hour typing. Some owners would rather send what they have and let Entrisa set
it up.

**Decided:**

- **Add a list (hosts and the team).** Under each list on Setup, "Add a list"
  takes pasted rows (comma, tab as a spreadsheet's copy gives, or semicolon) or a
  CSV file the browser reads as text. Columns: name, email, language (`en` or
  `es`, also English, Spanish, Español, Inglés, any case); a first row of column
  names in English or Spanish sets their order. A blank language takes the
  screen's language. The API checks the list and returns every row with its
  line number and a reason when it cannot be added: no name, name over 120
  characters, name with a web address, email not valid, language not en or es,
  same email as a row above, already added (by email, within the site: active
  hosts for hosts, team members not removed for the team). The preview is
  checked as soon as the text settles (no separate "check" tap); "Add N from
  this list" adds every good row in one transaction. Over 50 rows: nothing is
  added and the list says so. Each person added writes its own audit entry
  (`host.added` with `from: "list"`; `user.invited` for the team, exactly as
  one typed in, including the invitation email). Team rows join as Staff; roles
  are changed afterwards.
- **The list is data, never code.** Nothing in it is ever run. A cell starting with
  `=`, `+`, `-` or `@` is stored as typed; the one place these names are
  written back out as a spreadsheet (the visit CSV) already prefixes such cells
  with an apostrophe.
- **Invite Entrisa as helper.** On Team, an owner can invite Entrisa; admins and
  staff get 403. The invitation always goes to `COMPANY.email`
  (hello@entrisa.com) in `@app/shared/legal`, named "Entrisa"; an owner cannot
  point it anywhere else, and that address cannot be invited as an ordinary
  member or from a list. Entrisa joins as an admin with `users.helper_until` set
  to 7 days after the invitation (a check keeps a helper an admin; its role
  cannot be changed; it can be removed sooner). Team shows it as "Helper from
  Entrisa · access ends <date>". While one runs, a second invitation is
  refused; once it has ended, inviting again starts a new 7 days for the same
  user row.
- **The end is enforced at the request.** `app.resolve_session` (same signature)
  refuses a helper past `helper_until` by the database's clock and returns the
  end, and the API also refuses it by its own clock (`ServerDeps.now`, which
  tests move). Either one ending it is enough. A job removes it afterwards.
- **The helper's changes are marked.** A `BEFORE INSERT` trigger on
  `audit_log` turns `actor_type 'user'` into `'support'` whenever the actor is
  a helper (`actor_id` stays the helper's user id). It covers every audit entry
  written now or by code added later. `'support'` was already an allowed actor
  type (migration 0001). Those entries expire with the site's period, like its
  people's.
- **"Want us to set this up?"** On "Your site is ready", below the numbered
  steps and not one of them (the ten-minute budgets do not change): one tap
  picks a photo or PDF of the form the site uses today. Owners and admins send
  and see it (staff 403, no session 401, another site 404); it is listed there
  and on Setup under the team, each a download (attachment, sandboxed,
  `no-store`).
  - **Bucket on** (decision 0058): the same direct upload as every file. A
    ticket from `POST /api/staff/setup-help/forms/uploads` writes a
    `pending_uploads` row (new scope `setup`, kind `setup_form`, no visit,
    booking or expiry date); the browser PUTs; naming it checks the object
    outside any transaction, copies it to a key no signed PUT names, and records
    the copy and never the uploaded object, with the server's SHA-256. If the bucket does not answer in
    3 seconds the answer is 503 and the same upload can be named again; the
    verifier never leases a setup upload (it waits on no visit or booking), and
    one never named expires and is listed for deletion as before.
  - **Bucket off** (no `S3_*`: development, tests, CI): the file is the raw
    request body, checked by its own bytes, kept in Postgres in
    `setup_forms.data`. A row holds bytes or a key, never both.
  - Up to 8 MB; at most 5 a site a day (each emails Entrisa).
  - **Email to Entrisa** through the outbox (`setup_help_request`, to
    `COMPANY.email`): the site's name and a link to `/setup#team`, nothing else.
    Not the file, its name, or who sent it. Entrisa sees the file once the owner
    invites it as helper; the owner is told so after sending.
  - **Deleted 30 days after upload**, row and bucket object: the hourly job
    deletes the row and lists its key in `storage.deletions` in the same
    statement, and deletes the setup uploads that carried it. The audit entry
    (`setup_form.uploaded`) keeps the type, size and SHA-256, never the file's
    name.
- **Records from your previous system:** several files at once, sent one after
  another with one progress bar by bytes; a refused file says why and the rest
  go on.
- **One new cross-tenant function**, `app.end_setup_help()` (`SECURITY
DEFINER`, owned by `app_resolver`, listed in the definer-functions test),
  hourly from `jobs.ts`: ends helpers past their end (removed from the team,
  sessions revoked, a `system` entry `user.helper_ended`), deletes forms 30 days
  old, and removes `support` audit entries past the site's period. Its own
  function, so a later redefinition of the purge never drops it.
- **The bucket jobs know every table with a key.** The deletion job's guard and
  the nightly orphan sweep read `RECORD_KEY_TABLES` (documents, booking_files,
  setup_forms) instead of a fixed pair; a new invariant test fails if a table
  in `public` has a `storage_key` column and is not listed. Without it, a form
  in the bucket would have been swept a day after upload.

**Rejected:** a role column in the team list (fewer mistakes with one default);
letting an owner choose the helper's address; a helper that lasts until removed;
parsing the CSV in the browser (two parsers would disagree); emailing the form
itself or its uploader to Entrisa.

**Consequences:** `hello@entrisa.com` is a user row in each site that asked for
help, so a sign-in link requested for it lists those sites (until each ends).
Spanish strings added here are marked "needs a native read".
