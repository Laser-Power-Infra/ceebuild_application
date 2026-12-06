-- Factory "Add photos" (Puja 06-12-2026): photos of the challan / weighbridge slip on RM inward and on galvanising
-- OUT / IN challans. The file is in S3; the AI read (one lite call per file, cached by file hash in acc_ai_cache)
-- pre-fills the entry fields for the user to confirm. Additive, idempotent.
CREATE TABLE IF NOT EXISTS factory_photos (
  id            SERIAL PRIMARY KEY,
  kind          TEXT        NOT NULL,              -- RM_INWARD | GALV_OUT | GALV_IN
  ref_key       TEXT        NOT NULL,              -- vendor:<id> (RM inward, before the receipt is saved) | challan:<id>
  s3_key        TEXT,                              -- null when file storage is not set up
  file_name     TEXT        NOT NULL,
  file_hash     TEXT        NOT NULL,              -- sha256 of the file
  ai_read       JSONB,                             -- fields read from the photo (null = not read)
  ai_note       TEXT,                              -- why not read / cached
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS factory_photos_ref ON factory_photos (kind, ref_key);
CREATE INDEX IF NOT EXISTS factory_photos_hash ON factory_photos (file_hash);
