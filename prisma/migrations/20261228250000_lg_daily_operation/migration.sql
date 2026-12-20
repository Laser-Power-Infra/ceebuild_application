-- Legacy date-wise operations (Puja 21-12-2026, "Ceebuild – All Sheets" tab ORDER TO EXEC – DAILY OPERATION ENTRY
-- AGAINST PLANING, Mar–Jun 2025): one row per sheet row and process with pcs > 0, linked to the S4 planning line by
-- planning no + mark + section + length. History only (backward mapping, order trail); never live production / stock.
CREATE TABLE IF NOT EXISTS "lg_daily_operation" (
  "id" SERIAL PRIMARY KEY,
  "row_key" TEXT NOT NULL,
  "process" TEXT NOT NULL,
  "op_date" DATE NOT NULL,
  "planning_no" TEXT,
  "mark_no" TEXT,
  "section_key" TEXT,
  "length_mm" DECIMAL(12, 2),
  "pcs" DECIMAL(16, 3) NOT NULL,
  "kg_per_pc" DECIMAL(14, 3),
  "party_raw" TEXT,
  "challan_no" TEXT,
  "planning_lg_row_id" BIGINT,
  "lg_order_id" INTEGER,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE ("row_key", "process")
);
CREATE INDEX IF NOT EXISTS "lg_daily_operation_plan" ON "lg_daily_operation" ("planning_lg_row_id");
CREATE INDEX IF NOT EXISTS "lg_daily_operation_order" ON "lg_daily_operation" ("lg_order_id", "op_date");
