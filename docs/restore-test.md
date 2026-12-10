# Restore test: Railway Postgres backup (about 30 minutes, about a page)

**Goal:** prove a backup of production actually restores and contains recent data, without ever touching production. Run it once before launch, then quarterly and after any big migration.

**Rule:** never use the plain **Restore** button on the production Postgres. That swaps production's data volume. The test uses **Restore into new service**, which copies the backup to a separate service and leaves production untouched.

**How backups work today:** Railway volume backups on the `Postgres` service (Backups tab; daily kept 6 days, weekly 27 days, monthly 89 days when all three schedules are on). A backup that has never been restored is unproven; this test is how we prove it.

## Steps

1. **Check backups exist.** Railway → project → `Postgres` service → **Backups**. Confirm daily/weekly/monthly schedules are on and note the newest backup's date/time. If none, click **Backup now**, wait for it, continue.
2. **Baseline production (read-only).** Postgres service → **Variables** → copy `DATABASE_PUBLIC_URL` (if missing: Settings → Networking → enable TCP proxy). In a terminal in the repo, replace the database name at the end of the URL with `site_entry`, then run:
   `RESTORE_CHECK_URL='<that URL>' pnpm --filter @app/api restore:check -- --label production`
   Save the output. It only reads, and prints counts and timestamps, no names or emails.
3. **Restore into a new service.** Backups tab → the **⋮** menu on the backup row → **Restore into new service** → confirm. Rename the new service `pg-restore-test`.
   Before you click **Deploy** on the staged changes (Details banner on the canvas): it must show **one new service with a new volume only**. If it shows any change to `Postgres` or the app service, **discard it and stop.**
   (If the ⋮ menu has no such option, stop and use the fallback below.)
4. **Verify.** In `pg-restore-test` copy its `DATABASE_PUBLIC_URL` (enable TCP proxy if needed), set the database name to `site_entry`, run:
   `RESTORE_CHECK_URL='<restored URL>' pnpm --filter @app/api restore:check -- --label restored`
5. **Read the result.** Every check line says PASS. Row counts are at or below the production baseline from step 2 and close to it; "latest visit" is on or just before the backup's timestamp, never weeks older; migrations match the repo. Write down: backup date/time, minutes the restore took, and the date of this test (in your notes or at the bottom of `docs/restore-test.md`).
6. **Clean up the same day.** `pg-restore-test` holds real visitor data. Turn off its TCP proxy, then Settings → **Delete service**, and delete its volume (check the volume is attached to `pg-restore-test`, never to `Postgres`; deleting a volume deletes its backups). Confirm production: `https://app.entrisa.com/api/health` says `{"status":"ok","database":"ok"}` and the Postgres Backups tab is unchanged.

**Fallback (no "Restore into new service"):** add a temporary second Postgres from the template, `pg_dump --format=custom --no-owner "$PROD_PUBLIC_URL" > prod.dump`, `pg_restore --no-owner --dbname "$TEMP_URL" prod.dump`, then run step 4's check against the temporary database and delete it. That proves your data dumps and restores, but not Railway's own backups, so say so in your notes.

**Never:** paste connection URLs into chat or commit them; run the check against production for anything but the read-only baseline; leave the test service running overnight.

## Test log

| Date | Backup used | Minutes to restore | Result |
| ---- | ----------- | ------------------ | ------ |
