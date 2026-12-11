-- Rule 245 (Puja 11-12-2026: "connect the gsheet directly" – no manual download / upload). The project purchase history
-- (Laser Power BI) Google Sheet is read from the server (the app's Google service account first, then the mailbox's
-- Drive sign-in) and loaded by the same workbook loader as Maintenance LASER_PURCHASE_HIST_1112; the app still keeps
-- dated snapshots in its own DB (as-is, never deleted) – the sheet is only the source. Additive and idempotent (can be
-- applied from Admin › Maintenance):
--   exec_settings LASER_PURCHASE_SHEET_ID   the sheet to read (id or link; Admin can change it)
--   scheduled_jobs laser-purchase-sync      daily 07:00 IST + Run now (Admin › Scheduler) / Sync now on the page
--   laser_purchase_snapshots.source         also 'GSHEET' (the CHECK is only widened; FILE / N8N rows unchanged)

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('LASER_PURCHASE_SHEET_ID', '1tufqtvLbTRmdfyHYRLBuZwp6Lb-Hst_iFlsMwRnwTRQ', 'Project purchase history (Laser Power BI): Google Sheet read by the daily sync laser-purchase-sync / Sync now (sheet id or link; share the sheet as Viewer with the Google account shown on Sales › Project purchase history)', 'Legacy data', FALSE)
ON CONFLICT (key) DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('laser-purchase-sync', 'Project purchase history (Laser Power BI) – Google Sheet sync (daily 07:00)', 'SCHEDULED', '0 7 * * *', TRUE,
   'Rule 245: the Google Sheet of exec_settings LASER_PURCHASE_SHEET_ID is read as .xlsx from the server (app service account, else the mailbox Drive sign-in) and loaded by the same loader as Maintenance LASER_PURCHASE_HIST_1112 – every tab as-is, PO nos. mapped to app orders by rules only. A new snapshot (source GSHEET) only when the cells differ from a loaded snapshot, else "No change"; "No access" names the Google account to give Viewer access on the sheet. Page: Sales › Project purchase history (Laser) – Sync now (Admin).',
   'App only', 245)
ON CONFLICT (job_key) DO NOTHING;

DO $$
BEGIN
  IF to_regclass('laser_purchase_snapshots') IS NOT NULL AND NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'laser_purchase_snapshots_source_chk' AND pg_get_constraintdef(oid) LIKE '%GSHEET%'
  ) THEN
    ALTER TABLE laser_purchase_snapshots DROP CONSTRAINT IF EXISTS laser_purchase_snapshots_source_chk;
    ALTER TABLE laser_purchase_snapshots ADD CONSTRAINT laser_purchase_snapshots_source_chk CHECK (source IN ('FILE', 'N8N', 'GSHEET'));
  END IF;
END $$;
