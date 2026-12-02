-- WP4 (02-12-2026 r3): assembly drawings (PDF + compressed copy < 3 MB) uploaded to the order's Drive
-- folder through n8n ("order-drive-upload", anyone with link = editor), link stored in the approval
-- register, mail drafted on the order's Drawings thread (auto-send default OFF). Additive only.

ALTER TABLE approval_register ADD COLUMN IF NOT EXISTS drive_file_id TEXT NULL;
ALTER TABLE approval_register ADD COLUMN IF NOT EXISTS drive_link TEXT NULL;
ALTER TABLE approval_register ADD COLUMN IF NOT EXISTS drive_lite_link TEXT NULL;

CREATE TABLE IF NOT EXISTS ad_drive_shares (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  -- REQUESTED | UPLOADED | FAILED
  status TEXT NOT NULL DEFAULT 'REQUESTED',
  -- [{ fileId, variant FULL|LITE, docNo, rev, title, fileName, sizeBytes }]
  files JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- [{ fileId, driveFileId, url }] from n8n
  drive_files JSONB NULL,
  folder_id TEXT NULL,
  folder_url TEXT NULL,
  error TEXT NULL,
  thread_id TEXT NULL,
  mail_to TEXT NULL,
  mail_cc TEXT NULL,
  mail_subject TEXT NULL,
  mail_body TEXT NULL,
  -- NONE | DRAFT | SENT | FAILED
  mail_status TEXT NOT NULL DEFAULT 'NONE',
  mail_note TEXT NULL,
  mail_message_id TEXT NULL,
  mail_sent_at TIMESTAMPTZ NULL,
  mail_sent_by_name TEXT NULL,
  requested_by_name TEXT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ NULL
);
CREATE INDEX IF NOT EXISTS ad_drive_shares_order_idx ON ad_drive_shares (order_id, id);
CREATE INDEX IF NOT EXISTS ad_drive_shares_status_idx ON ad_drive_shares (status);

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('AD_DRIVE_UPLOAD_ENABLED', 'false', 'Upload assembly drawings to the order Drive folder through n8n "order-drive-upload" (false = not uploaded)', 'Documents', FALSE),
  ('AD_LINK_MAIL_AUTO_SEND', 'false', 'Mail the AD Drive links on the order''s Drawings thread automatically after the upload (false = draft, a person sends)', 'Documents', FALSE)
ON CONFLICT (key) DO NOTHING;
