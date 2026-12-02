-- Finance reconciliation (Puja 01-12-2026 "Key checks"): Tally purchase vs indent / PO, Tally job work vs app movements and rate contracts.
-- Settings (single row id = 1) and remarks on exceptions (an exception explained by the accounts team stays listed, marked explained).
CREATE TABLE IF NOT EXISTS recon_settings (
  id INTEGER PRIMARY KEY DEFAULT 1,
  qty_tol_pct NUMERIC(6,2) NOT NULL DEFAULT 1,
  rate_tol_pct NUMERIC(6,2) NOT NULL DEFAULT 1,
  po_wait_days INTEGER NOT NULL DEFAULT 15,
  jw_wait_days INTEGER NOT NULL DEFAULT 15,
  updated_by_name TEXT,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO recon_settings (id) VALUES (1) ON CONFLICT (id) DO NOTHING;
CREATE TABLE IF NOT EXISTS recon_exception_notes (
  id SERIAL PRIMARY KEY,
  exception_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'EXPLAINED',
  remark TEXT NOT NULL,
  created_by_name TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS recon_exception_notes_key_idx ON recon_exception_notes (exception_key)
