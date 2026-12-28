# 0123 No bearer token, sign-in link or row value in a log

**Status: Proposed (December 28, 2026)**, a fix from the read-only bug review of
main at 6e34f5a (findings M7, L9, L10). Decisions 0021, 0060 and 0087 stand;
this makes the logs keep to them.

## What was wrong

- **M7: bearer tokens in the request log.** The request serializer masked only
  the paths a list named (`redactPathSecrets`: the lead webhook, invites, video
  tickets, certificate links). Every other link that grants access by its path
  was logged whole on every request: the auditor's link (`/api/auditor/:token`,
  a site's whole record), a visitor's pass, a booking's manage and details
  links, the booking page, a document link, the entry code, the unsubscribe
  link, and the web pages that carry them (`/auditor/…`, `/e/…/pass/…`,
  `/auth/…`, `/book/…`, `/bookings/…`). On 6e34f5a the new rule test finds 60
  API routes and 7 pages that log their token.
- **L9: sign-in links in the log.** `EMAIL_TRANSPORT` defaults to `log`, with no
  guard in production, and the log transport wrote each email whole: address,
  subject, text and the sign-in link, which is a session for whoever reads it.
- **L10: row values in the error log.** An unhandled error was logged with
  every field node-postgres gives it. A unique violation on a table without
  row-level security (`growth.leads`) carries the duplicate address in its
  `detail`; a cast error quotes the value in its message.

## Decided

- **Secrets are masked from the route definitions, not a list.** Every route
  registered on the server whose path has a parameter named as a token or a
  secret (`/token|secret/i`: `:token`, `:entryToken`, `:passToken`,
  `:pageToken`, `:bookingToken`, `:documentToken`, `:secret`) has that path
  part logged as `[redacted]` (`src/http/log-redaction.ts`). A route added
  later is covered by its parameter's name. The web app's pages with a token
  are matched the same way from `PAGE_ROUTES`; a query value whose name says
  token or secret is masked too. The old list stays as it was, applied first.
- **The rule test walks every such route** (`test/invariants/no-tokens-in-logs.test.ts`):
  each is requested with made-up tokens, and every log line is searched for
  them; so is every page of the web app's router with a token in its path,
  read from its source. It names its own rule rather than importing the
  server's, so a narrowed server rule fails it.
- **Production refuses `EMAIL_TRANSPORT=log`.** With `NODE_ENV=production` the
  config check stops the server unless email goes through Resend or Postmark.
  The log transport writes the template's name, the recipient's domain and the
  text's length, never the address, subject, text or a link.
- **A file transport for development and the browser suites.**
  `EMAIL_TRANSPORT=file` appends each email whole to `EMAIL_OUTBOX_FILE`, a
  local file that is not the log, and is refused in production like `log`. The
  browser suites read sign-in and invite links from it (`e2e/mailbox.ts`)
  instead of from the API's log.
- **A database error is logged by what names it.** The logger's `err`
  serializer writes a Postgres error's code, severity, constraint, table,
  column, schema, data type and routine, and its stack frames. Its message is
  replaced by `database error <code>`; its detail, hint, where, query and
  parameters are never written. Any other error is written as before.

## Rejected

- **Extending the list in `redactPathSecrets`.** That is how M7 happened: each
  new link needed someone to remember the list.
- **Keeping the log transport's links behind a flag in production.** Railway's
  logs are readable by everyone with access to the project and kept on
  Railway's side; a sign-in link there is a session.
- **Dropping the error's code with its message.** The code and constraint are
  what someone fixing the failure needs, and they hold no row's value.

## What this changes for a deploy

A service with `NODE_ENV=production` and `EMAIL_TRANSPORT=log` (or unset) no
longer starts. Production must have `EMAIL_TRANSPORT=resend` with its key
before this ships. A staging service without email runs with
`NODE_ENV=development`. Nothing here deletes a log line, purges old logs, or
revokes or rotates a link.
