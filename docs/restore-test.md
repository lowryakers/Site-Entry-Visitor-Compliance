# Restore test: Railway Postgres backup (about 30 minutes, about a page)

**Goal:** prove a backup of production restores and holds recent data, without touching production. Run it once before launch, then quarterly and after any big migration.

**How:** a temporary job service inside Railway reads production (a read-only baseline) and the restored copy over Railway's private network, prints PASS/FAIL and a count comparison to its logs, and exits. Nothing is opened to the internet, and nobody copies a connection URL.

**Rule:** never use the plain **Restore** button on the production Postgres. It swaps production's data volume. Only **Restore into new service**.

## Steps (project `spectacular-courage`, environment `production`)

1. **Fresh backup.** `Postgres` → **Backups** → **Backup now**, and wait for it. Baseline and restored copy are then minutes apart. Note the backup's time.
2. **Restore into a new service.** On that backup's row, **⋮** → **Restore into new service**. The staged changes (banner on the canvas) must show **one new service with a new volume**, nothing else. If they show any change to `Postgres` or the app, **discard and stop**. Deploy, then rename the new service `pg-restore-test`. Note how many minutes the restore took.
3. **Create the job service.** **New** → **GitHub repo** → this repo, branch `main`. Rename it `restore-job`. **No domain, no TCP proxy.** In its **Settings**:
   - **Config-as-code → Railway Config File:** `/railway.restore-job.json`, if Railway offers the field.
   - Then check each setting, and set any that differ by hand (Railway may not apply a config file to a new service):
     - Build command `node --version`
     - **Pre-deploy command empty.** If it shows `pnpm --filter @app/api release`, the app's `railway.json` is being applied: clear it.
     - Start command `pnpm --filter @app/api restore:job`
     - **Healthcheck path empty**
     - Restart policy **Never**
4. **Variables, as references only** (`restore-job` → **Variables**). Never paste a value.
   - `BASELINE_DATABASE_URL` = `${{Postgres.DATABASE_URL}}`
   - `RESTORED_DATABASE_URL` = `${{pg-restore-test.DATABASE_URL}}`

   These are each Postgres service's own superuser URL on the private network. The job switches the database name to `site_entry` itself.

5. **Deploy and read the logs** of `restore-job`. It checks `production`, then `restored`, then prints a **COMPARISON** block and, last, `RESTORE JOB: PASS` or `RESTORE JOB: FAIL`. It never prints a URL, password or row.
6. **Clean up the same day.**
   1. Delete `restore-job`. Until then it redeploys on every push to `main`.
   2. Delete `pg-restore-test`, then its volume. Check that the volume is attached to `pg-restore-test`, never to `Postgres`: deleting a volume deletes its backups.
   3. Confirm `https://app.entrisa.com/api/health` says `{"status":"ok","database":"ok"}`.
   4. Confirm the `Postgres` Backups list is unchanged.

## Reading the result

- **PASS** needs both checks' lines to say PASS: migrations match the repo, row-level security is forced, and the append-only triggers are in place.
- **Counts:** the restored copy should be at or just below the baseline. A few rows added since the backup are normal.
  - A **WARN** for a copy with _more_ rows than production, or a table on one side only, is for you to explain (a retention purge, or a migration after the backup). It is not a failure.
- **Latest visit:** should be on or just before the backup's time, never weeks older.
- **`FAIL … cannot bypass row-level security`:** a variable points at an app login (`se_api`, `se_owner`), not the Postgres service's own URL.

Write the date, backup used, minutes to restore and result in the Test log below.

**Alternative (laptop):** `RESTORE_CHECK_URL='<superuser URL>' pnpm --filter @app/api restore:check -- --label <name>` checks one database. It needs a route to Postgres, and production's Postgres has no public proxy, so use it only for local or temporary databases.

**Fallback (no "Restore into new service"):** add a temporary second Postgres from the template, `pg_dump --format=custom --no-owner` production into it with `pg_restore --no-owner`, from a service inside the project. Then point `RESTORED_DATABASE_URL` at it and delete it afterwards. That proves your data dumps and restores, but not Railway's own backups, so say so in the log.

**Never:**

- Open a public (TCP) proxy on production Postgres.
- Paste connection URLs into chat, files or commits.
- Run anything but the read-only baseline against production.
- Leave either temporary service running overnight.

## Test log

This test covers **Postgres only, not the file bucket** (decision 0058). The
bucket is not in the Postgres backups and has no versioning or snapshots.

| Date       | Backup used                      | Minutes to restore | Result                                                     |
| ---------- | -------------------------------- | ------------------ | ---------------------------------------------------------- |
| 2026-12-10 | Daily backup (Dec 9, 23:51 MT)   | not recorded       | INCONCLUSIVE: the restore worked; the check could not run. |
| 2026-12-11 | Manual backup (Dec 11, 09:53 MT) | not recorded       | PASS, via the one-off restore-job: 34 tables identical.    |
