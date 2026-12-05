# Applying the 15 pending migrations (04–05 Dec 2026) – steps for Niloy

Run these **on the server** (192.168.1.190), in the project folder that has the `.env` with `DATABASE_URL`.
Never type the connection string or password on the command line – the commands below read it from `.env`.
Do it when nobody is entering data (lunch or after 18:00).

The 15 migrations (applied in this order by `prisma migrate deploy`):

| # | Migration | What it does |
|---|---|---|
| 1 | `20261204150000_people_entry_duties` | adds `people.entry_duties` (who does what) |
| 2 | `20261204170000_attendance_days` | new table `attendance_days` |
| 3 | `20261204180000_proposed_vendor_overrides` | new table `proposed_vendor_overrides` |
| 4 | `20261204190000_zinc_norms_by_galvaniser` | zinc norm columns; **sets the existing 4 zinc rows to Sinha, status PENDING**; drops the old (thickness, date) unique key; adds `galv_challan_ext.zinc_norm_snapshot` |
| 5 | `20261205090000_production_entry_kg` | adds `kg` to `production_entry` / `production_entries` and **fills kg on existing entries** |
| 6 | `20261205120000_lab_tests` | new tables `test_param_master` (E250 BR rows, PENDING), `lab_test_results`, `lab_test_samples` |
| 7 | `20261205150000_mill_tc_switch_zinc_tol` | adds `orders.qap_accepts_mill_tc` (default yes) and `galv_zinc_norms.tol_pct` (default 2) |
| 8 | `20261205170000_zinc_receipts` | new table `zinc_receipts` (zinc bought / received into stock) |
| 9 | `20261205180000_order_actions` | new table `order_actions` (action plan per order) |
| 10 | `20261205190000_client_reports` | new tables `client_report_orders` (on / off and first-mail approval per order), `client_report_links` (portal links), `client_report_log` (send log) |
| 11 | `20261205200000_mapping_fix_additional_supply` | new tables `additional_supply_lots`, `additional_supply_lot_lines`, `additional_supply_cost_lines`; adds `production_entry.addl_lot_line_id`, `production_entry.map_source` |
| 12 | `20261205210000_tally_links` | new table `tally_links` (Tally voucher matched to each indent line / challan / invoice) |
| 13 | `20261205220000_dispatch_docs` | adds `ref_table`, `ref_id`, `file_hash`, `ai_extract`, `ai_model` to `order_documents`; new tables `dispatch_section_lines`, `supplied_trace` |
| 14 | `20261205230000_copy_sources` | adds `drive_url`, `source_ref` to `order_documents`, `weight_check` to `dispatch_section_lines`; new table `legacy_corrections`; adds `supplied_trace.corrections` |
| 15 | `20261206090000_enquiry_mailboxes` | adds `mailbox`, `message_id`, `subject_key`, `dup_of_id` to `enquiry_intakes` |

`prisma migrate deploy` also applies any older migration not yet applied (for example `20261204130000_puja_decisions_04_12`) – step 2a shows the list before anything runs.

---

## 1. Full database backup

```bash
cd /path/to/ceebuild_application          # the folder with .env
set -a; . ./.env; set +a                   # loads DATABASE_URL into this shell only
mkdir -p backups
STAMP=$(date +%Y%m%d_%H%M)
pg_dump "$DATABASE_URL" -Fc -f backups/pre_migrations_${STAMP}.dump
```

Check the backup before going on:

```bash
ls -lh backups/pre_migrations_${STAMP}.dump          # size must not be tiny (several MB)
pg_restore -l backups/pre_migrations_${STAMP}.dump | head -20   # must list tables, no error
```

If `pg_dump` says "server version mismatch", use the pg_dump of the same major version as the server
(for example `/usr/lib/postgresql/16/bin/pg_dump`). **Do not continue without a good backup.**

## 2. Apply the migrations

a) See what is pending (changes nothing):

```bash
npx prisma migrate status
```

It lists the migrations not yet applied – expect the 15 above (and possibly older ones).

b) Apply:

```bash
npx prisma migrate deploy
```

It applies each pending migration in order and stops at the first error. Each one prints
"Applying migration …". The last line should say "All migrations have been successfully applied."

If the app runs only inside Docker and `npx` is not on the server, run the same two commands in the
container: `docker ps` (find the app container name), then
`docker exec -it <container> npx prisma migrate status` and `docker exec -it <container> npx prisma migrate deploy`.

## 3. Check they applied

```bash
npx prisma migrate status        # must say: Database schema is up to date!
```

Spot checks (read-only):

```bash
psql "$DATABASE_URL" -c "SELECT migration_name, finished_at FROM _prisma_migrations ORDER BY finished_at DESC LIMIT 10;"
psql "$DATABASE_URL" -c "SELECT count(*) FROM attendance_days;"                          # 0, no error
psql "$DATABASE_URL" -c "SELECT party_id, status, tol_pct FROM galv_zinc_norms;"           # 4 rows, PENDING, Sinha's id
psql "$DATABASE_URL" -c "SELECT count(*) AS with_kg FROM production_entry WHERE kg IS NOT NULL;"
psql "$DATABASE_URL" -c "SELECT kind, param, status FROM test_param_master ORDER BY kind, param;"  # 11 rows, PENDING
psql "$DATABASE_URL" -c "SELECT count(*) FROM orders WHERE qap_accepts_mill_tc;"
psql "$DATABASE_URL" -c "SELECT count(*) FROM zinc_receipts;"                           # 0, no error
psql "$DATABASE_URL" -c "SELECT count(*) FROM order_actions;"                           # 0, no error
psql "$DATABASE_URL" -c "SELECT count(*) FROM additional_supply_lots;"                   # 0, no error
psql "$DATABASE_URL" -c "SELECT count(*) FROM tally_links;"                              # 0, no error
```

Then open the app: Factory entry → Summary, Inspection → Chemical tests, Galvanising → challans (zinc norm
master shows Sinha / Pending), Attendance, Action plans, Client execution reports – none should say "not set up on the server yet".

If `galv_zinc_norms` shows `party_id` empty, Sinha is not in the vendor master as a GALVANISER – tell
Minmoy; the rows stay PENDING and nothing breaks.

### After the migrations – two dry runs to send to Puja (they write nothing)

```bash
node --env-file=.env --conditions=react-server --import tsx scripts/load_oldstock_cut_0112.ts      # -> scratch/oldstock_cut_0112_dryrun.xlsx
node --env-file=.env --conditions=react-server --import tsx scripts/mapping_fix.ts                 # -> reports/mapping-fix-<date>.xlsx
node --env-file=.env --conditions=react-server --import tsx scripts/backfill_supplied.ts           # -> reports/supplied-backfill-<date>.xlsx (last 2 years)
node --env-file=.env --conditions=react-server --import tsx scripts/read_mail_copies.ts           # -> reports/mail-copies-<date>.xlsx (no download, no AI call)
```

Send the four files to Puja. Run them with `--apply --by <your admin username>` **only after she approves**, after a fresh backup (step 1).
Order: old-stock loader first (its lines are locked and the mapping fix skips them), then the mapping fix, then the mail copies (`--apply --by <admin> --limit 200`), then the supplied backfill.

## 4. If anything fails – roll back from the backup

1. Stop the app so nobody writes meanwhile: `docker ps`, then `docker stop <container>`.
2. Restore the backup over the database (replaces every object with the backed-up version):

   ```bash
   set -a; . ./.env; set +a
   pg_restore --clean --if-exists --no-owner -d "$DATABASE_URL" backups/pre_migrations_${STAMP}.dump
   ```

   (If you opened a new terminal, `STAMP` is gone – use the full file name from `ls backups/`.)
3. Check: `npx prisma migrate status` now shows the 15 as not applied again.
4. Start the app: `docker start <container>`.
5. Send Minmoy the error text printed by `prisma migrate deploy` (it names the migration and the SQL line).
   Do not try again until it is fixed.

A failed migration that left nothing half-done can instead be marked and retried after the fix:
`npx prisma migrate resolve --rolled-back <migration_name>` – only if Minmoy confirms.

---

## 5. Nightly backup straight to Google Drive (set up once)

1. Puja gives the Drive folder link (private to her / Niloy). The folder ID is the part after `/folders/`.
2. Create a Google service account with Drive access, download its JSON key to the server (e.g. `/etc/ceebuild/drive-key.json`, `chmod 600`), and share the Drive folder with the service account's email (Editor).
3. Install rclone once: `sudo apt install rclone` (or the rclone install script).
4. Add to the server's `.env` (never to git):
   ```
   GDRIVE_BACKUP_FOLDER_ID=<folder id>
   RCLONE_CONFIG_GDRIVE_TYPE=drive
   RCLONE_CONFIG_GDRIVE_SCOPE=drive
   RCLONE_CONFIG_GDRIVE_SERVICE_ACCOUNT_FILE=/etc/ceebuild/drive-key.json
   ```
5. Test once by hand: `bash scripts/backup_to_drive.sh` – the last line says `backup ok`, and the file shows in the Drive folder.
6. Schedule it daily at 01:00: `crontab -e` and add
   `0 1 * * * cd /path/to/ceebuild_application && bash scripts/backup_to_drive.sh >> backups/backup.log 2>&1`
7. Restore from Drive = download the dump, then step 4 above (`pg_restore --clean --if-exists --no-owner …`).

## 6. Google Drive links in mails (optional, once)

Private Drive files linked in mails are read only with Drive read access on the mailbox sign-in:
`npm run gmail-auth -- --drive` (sign in as info@ceebuildcompany.com), put the new `GMAIL_REFRESH_TOKEN` and `GMAIL_DRIVE=on`
in `.env`, restart the app. Without it those files are listed "Drive login required" and are attached by hand on Order trace.

## 7. Enquiries from Puja's mailbox (n8n, once)

The workflow exists in n8n (switched off): "Ceebuild – Read enquiry mails (Puja's mailbox → dashboard)",
https://pujagrwal1506.app.n8n.cloud/workflow/5xchTyqNseUUFUcG (Puja's personal project). Every 15 min it lists her enquiry-looking
threads → `POST /api/n8n/enquiry-threads-check` → reads each new thread with Gemini → `POST /api/n8n/enquiry-intake` (mailbox "puja").

Before switching it on:
1. Apply migration 15 (`20261206090000_enquiry_mailboxes`) – without it the cross-mailbox duplicate check is skipped.
2. In n8n: check the Gmail credential on both Gmail nodes is Puja's mailbox ("Puja@laser" was auto-assigned).
3. Create the credential "Ceebuild dashboard API (n8n key)" (type: templated custom auth) with the headers `x-api-key`,
   `CF-Access-Client-Id`, `CF-Access-Client-Secret` – same values as the Ceebuild enquiry workflow – and select it on the two
   dashboard nodes; select "PAID API" on "Gemini reads the enquiry".
4. Run it once by hand, check Quotation → Enquiries, then switch it on.
