-- Tally sync load (22-12-2026): the daily load is refused when the sync tool's last finished run is older than this
-- (19–21 Dec 2026 the app read an old copy of the sync database and reported OK with 0 rows). Additive, idempotent.
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('TALLY_SYNC_STALE_HOURS', 'Tally sync – load refused when the last sync run is older than', 24, NULL, 'hours', false, 'The sync tool runs every 2 hours. Older than this = the job tally-sync-load fails with "Tally sync data is old" and loads nothing.')
ON CONFLICT ("key") DO NOTHING;
