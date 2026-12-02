-- M14b audit A (Puja 01-12-2026): sqm quote unit, ERP indent link, abnormal freight review.
-- Additive only.

-- Quote unit SQM (KESCo DTR fencing 7.08 / 7.09): sqm per set (enclosure) of the item, editable.
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS sqm_per_set TEXT;

-- ERP (Lighthouse) indent no. (CIND...) of an issued RM indent: PO / GRN progress per line.
ALTER TABLE rm_indents ADD COLUMN IF NOT EXISTS erp_indent_no TEXT;
CREATE INDEX IF NOT EXISTS rm_indents_erp_indent_no_idx ON rm_indents (erp_indent_no);
CREATE INDEX IF NOT EXISTS erp_indent_lines_indent_no_idx ON erp_indent_lines (indent_no);
CREATE INDEX IF NOT EXISTS erp_po_lines_indent_no_idx ON erp_po_lines (indent_no);

-- Abnormal freight (trips dropped as outliers from a lane): review decision per trip.
-- APPROVED = the trip is used in the lane rate again, REJECTED = stays excluded (reviewed).
CREATE TABLE IF NOT EXISTS freight_abnormal_reviews (
  id SERIAL PRIMARY KEY,
  trip_key TEXT NOT NULL UNIQUE,
  decision TEXT NOT NULL,
  note TEXT,
  lane TEXT,
  trip_rate DECIMAL(14, 2),
  decided_by_name TEXT,
  decided_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
