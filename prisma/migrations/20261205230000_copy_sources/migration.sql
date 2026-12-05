-- Copies read from the mailbox (attachments and Google Drive links) and scanned back to their record (user 05-12-2026).
-- Additive only.
ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS drive_url  TEXT;
-- Where the copy came from: mail message id + file name, or the Drive file id (dedupe on re-runs).
ALTER TABLE order_documents ADD COLUMN IF NOT EXISTS source_ref TEXT;
CREATE INDEX IF NOT EXISTS order_documents_source_ref_idx ON order_documents (source_ref);
-- Weight check of each section line read from a copy (rules, Costing Master BOM_CHECK WT_TOL_PCT).
ALTER TABLE dispatch_section_lines ADD COLUMN IF NOT EXISTS weight_check TEXT;

-- Legacy figures that fail the rules (user 05-12-2026): the legacy row is never changed; the rule figure is kept here
-- and used / shown highlighted in its place. One row per legacy source row + field.
CREATE TABLE IF NOT EXISTS legacy_corrections (
  id            SERIAL PRIMARY KEY,
  source_table  TEXT NOT NULL,
  source_id     TEXT NOT NULL,
  field         TEXT NOT NULL,
  legacy_value  NUMERIC(16,3),
  corrected     NUMERIC(16,3),
  rule          TEXT NOT NULL,
  order_id      INTEGER,
  created_by_name TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT legacy_corrections_key UNIQUE (source_table, source_id, field)
);
ALTER TABLE supplied_trace ADD COLUMN IF NOT EXISTS corrections JSONB;
