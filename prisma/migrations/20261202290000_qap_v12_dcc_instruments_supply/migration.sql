-- QAP v1.2 follow-ups (Puja 01-12-2026 QAP mails, LCC Rev 2 / 3, Satya's QC + RM supply mails).
-- Additive only.

-- 7.1 / every checkpoint: records attached as files (S3 keys), and the inspection call that raised it.
ALTER TABLE order_qap_checkpoints ADD COLUMN IF NOT EXISTS files JSONB NOT NULL DEFAULT '[]'::jsonb;
ALTER TABLE order_qap_checkpoints ADD COLUMN IF NOT EXISTS call_id INTEGER;
ALTER TABLE order_qap_checkpoints ADD COLUMN IF NOT EXISTS call_status TEXT;

-- Signed / stamped copy and client-approved copy per QAP revision.
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS signed_copy_key TEXT;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS signed_copy_name TEXT;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS signed_copy_at TIMESTAMPTZ;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS signed_copy_by TEXT;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS client_copy_key TEXT;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS client_copy_name TEXT;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS client_copy_at TIMESTAMPTZ;
ALTER TABLE order_qap_revisions ADD COLUMN IF NOT EXISTS client_copy_by TEXT;

-- QA record saved with an instrument out of calibration: the Admin override remark.
ALTER TABLE qa_records ADD COLUMN IF NOT EXISTS instrument_override TEXT;

-- Inspection call -> QAP checkpoint it offers (4.1 / 7.1 / a witness point).
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS qap_sl TEXT;

-- RM receipt: supply conditions checked at unloading (Satya 01-12-2026).
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS bundling_ok BOOLEAN;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS spacers_ok BOOLEAN;
ALTER TABLE rm_receipts ADD COLUMN IF NOT EXISTS handling_remarks TEXT;

-- Vendor master: approved sources / makes per section or material.
CREATE TABLE IF NOT EXISTS vendor_approved_sources (
  id              SERIAL PRIMARY KEY,
  vendor_id       INTEGER NOT NULL REFERENCES party_master(id) ON DELETE CASCADE,
  material        TEXT NOT NULL,
  makes           TEXT NOT NULL,
  remarks         TEXT,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS vendor_approved_sources_vendor_idx ON vendor_approved_sources (vendor_id);
