-- Generic Tally steel items (Puja 06-12-2026): "MS FLAT" / "MS Angle" … map to a category only; the size is kept
-- per voucher (from the GRN / gate inward / indent, AI-suggested, or filled by Stores). Split = several rows per voucher.
-- Additive only.
CREATE TABLE IF NOT EXISTS tally_voucher_size (
  id              SERIAL PRIMARY KEY,
  tl_purchase_id  BIGINT NOT NULL,
  section_key     TEXT NOT NULL,
  kg              NUMERIC(14, 3) NOT NULL,
  -- GRN | AD_REPORT | INDENT | AI | STORES
  source          TEXT NOT NULL,
  ref             TEXT,
  how             TEXT,
  set_by_name     TEXT,
  set_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tally_voucher_size_key ON tally_voucher_size (tl_purchase_id, section_key);
CREATE INDEX IF NOT EXISTS tally_voucher_size_purchase ON tally_voucher_size (tl_purchase_id);
