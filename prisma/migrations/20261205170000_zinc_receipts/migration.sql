-- Zinc stock at the factory (user 05-12-2026): zinc received (purchase); issued = zinc_issues (to galvanisers). Additive.
CREATE TABLE IF NOT EXISTS zinc_receipts (
  id            serial PRIMARY KEY,
  receipt_date  date NOT NULL,
  supplier      text NULL,
  invoice_no    text NULL,
  kg            numeric(14,3) NOT NULL,
  rate          numeric(12,2) NULL,        -- Rs/kg (Admin / office only)
  remarks       text NULL,
  created_by    text NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS zinc_receipts_date_idx ON zinc_receipts (receipt_date);
