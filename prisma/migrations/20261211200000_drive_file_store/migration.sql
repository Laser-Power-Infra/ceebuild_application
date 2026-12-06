-- Puja 06-12-2026: uploads saved in Google Drive (service account), not S3. Additive.
-- drive_moves: one row per old S3 file copied to Drive by the job drive-move (same key, Drive file id).
CREATE TABLE IF NOT EXISTS drive_moves (
  key        text PRIMARY KEY,
  drive_id   text NOT NULL,
  size_bytes bigint NULL,
  moved_at   timestamptz NOT NULL DEFAULT now()
);
-- drive-move: every 30 minutes, 300 files per run, until every S3 file is on Drive (S3 is never deleted by the app).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('drive-move', 'Move old uploads S3 → Google Drive (every 30 min)', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Copies every old upload from S3 to the Google Drive uploads folder under the same key (300 files per run) until none is left; needs FILE_STORE=drive, GOOGLE_DRIVE_SA_KEY and DRIVE_ROOT_FOLDER_ID on the server. S3 is not deleted.',
   'App only', 235)
ON CONFLICT (job_key) DO NOTHING;
