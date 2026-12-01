-- Legacy drawings and job cards copied into app storage (Puja 30-11, step 14). One row per legacy file
-- (type + legacy id), filled by scripts/legacy_download_files.ts. Additive only.
CREATE TABLE IF NOT EXISTS "legacy_file_downloads" (
  "id" SERIAL PRIMARY KEY,
  "type" TEXT NOT NULL,
  "legacy_id" TEXT NOT NULL,
  "project" TEXT,
  "mark" TEXT,
  "source_url" TEXT NOT NULL,
  "save_as" TEXT NOT NULL,
  "s3_key" TEXT,
  "content_type" TEXT,
  "bytes" INTEGER,
  "sha256" TEXT,
  "status" TEXT NOT NULL DEFAULT 'FAILED',
  "fail_reason" TEXT,
  "attempts" INTEGER NOT NULL DEFAULT 0,
  "downloaded_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "legacy_file_downloads_type_legacy_id_key" ON "legacy_file_downloads"("type", "legacy_id");
CREATE INDEX IF NOT EXISTS "legacy_file_downloads_status_idx" ON "legacy_file_downloads"("status");
CREATE INDEX IF NOT EXISTS "legacy_file_downloads_project_idx" ON "legacy_file_downloads"("project");
CREATE INDEX IF NOT EXISTS "legacy_file_downloads_mark_idx" ON "legacy_file_downloads"("mark");
