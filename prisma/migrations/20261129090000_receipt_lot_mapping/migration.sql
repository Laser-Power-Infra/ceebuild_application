-- RM receipt auto-mapping (Puja 28-11-2026): lot decision per size lot, reason, Admin override, debit note
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS replan_scrap_limit_pct NUMERIC(5,2) NOT NULL DEFAULT 2;
ALTER TABLE rm_receipt_lots ALTER COLUMN decision SET DEFAULT 'PENDING';
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS auto_decision TEXT;
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS decision_reason TEXT;
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS override_remark TEXT;
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS override_by_name TEXT;
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS mapping JSONB;
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS debit_kg NUMERIC(14,3);
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS debit_amount NUMERIC(14,2);
ALTER TABLE rm_receipt_lots DROP CONSTRAINT IF EXISTS rm_receipt_lots_chk;
ALTER TABLE rm_receipt_lots ADD CONSTRAINT rm_receipt_lots_chk CHECK (length_status IN ('OK', 'SHORT', 'OVER_TOL') AND decision IN ('PENDING', 'ACCEPTED', 'ACCEPTED_REPLANNED', 'REJECTED', 'DEBIT_NOTE') AND ordered_length_mm > 0 AND measured_length_mm > 0 AND nos > 0)
