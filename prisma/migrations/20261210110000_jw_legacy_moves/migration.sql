-- Job-work Bill Check legacy records (Puja 06-12-2026): rows of the "AD Report Ceebuild" gate sheet (OUT = black sent to
-- the galvaniser / job worker, IN-OUT = material back; Consumption / Sheet13-15 = older challan lists) and of the
-- server 242 job-work challans (to Jul 2025), loaded from an xlsx / csv export by the Maintenance job JW_LEGACY_LOAD
-- (dry run + report, apply, undo by created_by_name). Read by the bill check (src/modules/accounts/server/jwLegacy.ts).
-- Rows already in lg_s6_movement (same challan + direction + date) are not loaded again. Additive only.
CREATE TABLE IF NOT EXISTS "jw_legacy_moves" (
  "id" SERIAL PRIMARY KEY,
  "source" TEXT NOT NULL,
  "move_key" TEXT NOT NULL,
  "direction" TEXT NOT NULL,
  "move_date" DATE NOT NULL,
  "challan_no" TEXT,
  "party_raw" TEXT,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "kind" TEXT,
  "kg" DECIMAL(16, 3) NOT NULL,
  "description" TEXT,
  "file_name" TEXT,
  "sheet" TEXT,
  "row_no" INTEGER,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "jw_legacy_moves_key" ON "jw_legacy_moves" ("source", "move_key");
CREATE INDEX IF NOT EXISTS "jw_legacy_moves_date_idx" ON "jw_legacy_moves" ("move_date", "direction");

-- GI master = galvaniser rate contract (Puja 06-12-2026): tolerance of the bill rate vs the contract labour Rs/kg, and the
-- line qty below which a Tally bill line counts as "no qty in Tally bill" (qty 1 = lump sum, never amount ÷ 1).
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('GI_CONTRACT_TOL_PCT', 'Galvaniser bill – tolerance vs GI master contract', 0, NULL, '%', false, 'Puja 06-12-2026: every galvaniser bill line is checked against the GI master labour Rs/kg (vendor_rate_contracts, process GALVANISING) with this tolerance; above = "above contract – debit note candidate"'),
  ('JW_BILL_MIN_QTY_KG', 'Job-work bill – line qty up to this = no qty in Tally bill', 1, NULL, 'kg', false, 'Puja 06-12-2026: a Tally T06 line without a qty, or with qty up to this (1 = a lump-sum line), has no qty – the rate is taken on the challan weight and the bill is not in the rate-increase comparison')
ON CONFLICT ("key") DO NOTHING;
