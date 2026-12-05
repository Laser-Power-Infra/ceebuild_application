-- Tally data from the sync tool's PostgreSQL (ceebuild_tally_data on 192.168.1.190, user 05-12-2026) loaded into the
-- tl_* tables every morning. Insert only.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('tally-sync-load', 'Tally data from the sync database', 'SCHEDULED', '0 7 * * *', TRUE,
   'Reads the Tally sync PostgreSQL (ceebuild_tally_data, read-only) and loads every report into the tl_* tables: append by GUID from 01-04-2025, snapshots by the last sync date, nothing deleted, each report logged in tl_load_run.',
   'App only', 170)
ON CONFLICT (job_key) DO NOTHING;
