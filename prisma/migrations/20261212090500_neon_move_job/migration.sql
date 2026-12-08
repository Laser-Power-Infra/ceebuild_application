-- Minmoy 08-12-2026: files on Neon (FILE_DB_URL, table app_files on the Neon DB) instead of MinIO. Additive.
-- neon-move: every 10 minutes, 300 files per run, copies every old MinIO file to Neon under the same key (MinIO is not deleted).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('neon-move', 'Move old uploads MinIO → Neon (every 10 min)', 'SCHEDULED', '*/10 * * * *', TRUE,
   'Copies every old upload from MinIO to Neon (table app_files) under the same key, 300 files per run, until none is left; needs FILE_DB_URL on the server. MinIO is not deleted – when the run shows left 0, remove S3_* from the server .env.production and stop MinIO.',
   'App only', 236)
ON CONFLICT (job_key) DO NOTHING;
