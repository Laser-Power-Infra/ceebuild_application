-- Files on Google Drive, link kept in the database (Puja 23-12-2026: "all docs in Drive, the Drive link in Neon, no
-- base64 / file bytes in Neon"). One row per app file key; the file itself is only on Drive. Adds only – nothing deleted.
CREATE TABLE IF NOT EXISTS file_links (
  key            text PRIMARY KEY,
  drive_file_id  text NOT NULL,
  drive_link     text NOT NULL,
  content_type   text,
  size_bytes     integer,
  created_at     timestamptz NOT NULL DEFAULT now(),
  updated_at     timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS file_links_drive_file_id_idx ON file_links (drive_file_id);

-- The copy job now goes the other way: old uploads (Neon file store / MinIO) → Google Drive.
UPDATE scheduled_jobs SET label = 'Move old uploads Neon file store / MinIO → Google Drive (every 10 min)' WHERE job_key = 'neon-move';
