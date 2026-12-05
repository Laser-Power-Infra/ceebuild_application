-- Backward mapping of the S6 AD report (Puja 05-12-2026, contractor bill check 9 / ready stock): one row per S6 OUT /
-- IN-OUT row, tied back to the S1 movement lines of the same challan (marks, orders, sections) and split by section.
-- Legacy rows stay as they are (lg_row); this table is rebuilt by scripts/legacy_history.ts step 11b. Additive only.
CREATE TABLE IF NOT EXISTS "lg_s6_movement" (
  "lg_row_id" BIGINT PRIMARY KEY REFERENCES "lg_row" ("id"),
  "tab" TEXT NOT NULL,
  "move_date" DATE,
  "challan_no" TEXT,
  "challan_key" TEXT,
  "party_id" INTEGER REFERENCES "party_master" ("id"),
  "party_raw" TEXT,
  "description" TEXT,
  "move_type" TEXT NOT NULL,
  "type_why" TEXT,
  "kg" DECIMAL(16, 3),
  "amount" DECIMAL(16, 2),
  "rm_kg_sheet" DECIMAL(16, 3),
  "scrap_kg_sheet" DECIMAL(16, 3),
  "s1_rows" INTEGER NOT NULL DEFAULT 0,
  "s1_kg" DECIMAL(16, 3),
  "marks" TEXT,
  "lg_order_ids" TEXT,
  "by_section" JSONB NOT NULL DEFAULT '{}',
  "map_status" TEXT NOT NULL,
  "note" TEXT,
  "updated_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "lg_s6_movement_date_idx" ON "lg_s6_movement" ("move_date", "move_type");
CREATE INDEX IF NOT EXISTS "lg_s6_movement_challan_idx" ON "lg_s6_movement" ("challan_key");
