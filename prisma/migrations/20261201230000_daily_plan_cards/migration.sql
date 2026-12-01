-- Daily Plan -> production card -> entry per machine (Puja build guide 01-12-2026). New tables only
-- (additive), names as given by Puja. Linked to machines, section_master and bom_pieces by id / key.
CREATE TABLE IF NOT EXISTS "daily_plan" (
  "plan_id" SERIAL PRIMARY KEY,
  "plan_no" TEXT NOT NULL,
  "plan_date" DATE NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "note" TEXT,
  "created_by" TEXT,
  "created_by_id" INTEGER,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "released_by" TEXT,
  "released_at" TIMESTAMP(3),
  "closed_at" TIMESTAMP(3)
);
CREATE UNIQUE INDEX IF NOT EXISTS "daily_plan_plan_no_key" ON "daily_plan"("plan_no");
CREATE INDEX IF NOT EXISTS "daily_plan_plan_date_idx" ON "daily_plan"("plan_date");

CREATE TABLE IF NOT EXISTS "daily_plan_line" (
  "line_id" SERIAL PRIMARY KEY,
  "plan_id" INTEGER NOT NULL REFERENCES "daily_plan"("plan_id") ON DELETE CASCADE,
  "line_no" INTEGER NOT NULL,
  "item" TEXT,
  "section_key" TEXT NOT NULL,
  "section_label" TEXT,
  "bar_length_mm" INTEGER NOT NULL,
  "qty_bars" INTEGER NOT NULL,
  "qty_kg" DECIMAL(14,3),
  "kg_per_m" DECIMAL(10,3),
  "source" TEXT,
  "remarks" TEXT
);
CREATE INDEX IF NOT EXISTS "daily_plan_line_plan_id_idx" ON "daily_plan_line"("plan_id");

CREATE TABLE IF NOT EXISTS "production_card" (
  "card_id" SERIAL PRIMARY KEY,
  "card_no" TEXT NOT NULL,
  "plan_id" INTEGER NOT NULL REFERENCES "daily_plan"("plan_id") ON DELETE CASCADE,
  "plan_line_id" INTEGER NOT NULL REFERENCES "daily_plan_line"("line_id") ON DELETE CASCADE,
  "card_date" DATE NOT NULL,
  "section_key" TEXT NOT NULL,
  "section_label" TEXT,
  "bar_length_mm" INTEGER NOT NULL,
  "cutting_pattern" JSONB NOT NULL DEFAULT '[]',
  "bars_used" INTEGER NOT NULL DEFAULT 0,
  "scrap_mm" INTEGER NOT NULL DEFAULT 0,
  "scrap_pct" DECIMAL(6,2) NOT NULL DEFAULT 0,
  "pieces" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "closed_at" TIMESTAMP(3)
);
CREATE UNIQUE INDEX IF NOT EXISTS "production_card_card_no_key" ON "production_card"("card_no");
CREATE INDEX IF NOT EXISTS "production_card_plan_id_idx" ON "production_card"("plan_id");

CREATE TABLE IF NOT EXISTS "production_card_line" (
  "card_line_id" SERIAL PRIMARY KEY,
  "card_id" INTEGER NOT NULL REFERENCES "production_card"("card_id") ON DELETE CASCADE,
  "card_no" TEXT NOT NULL,
  "order_id" INTEGER NOT NULL,
  "po_number" TEXT NOT NULL,
  "client" TEXT,
  "mark_no" TEXT NOT NULL,
  "bom_line_id" INTEGER,
  "part_code" TEXT,
  "member" TEXT,
  "cut_length_mm" INTEGER NOT NULL,
  "planned_pcs" INTEGER NOT NULL,
  "unit_wt_kg" DECIMAL(14,3),
  "part_drawing_file_id" INTEGER,
  "approved_drawing_no" TEXT,
  "process_route" JSONB NOT NULL DEFAULT '[]',
  "route_source" TEXT,
  "route_hold" TEXT,
  "priority_note" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "closed_at" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "production_card_line_card_id_idx" ON "production_card_line"("card_id");
CREATE INDEX IF NOT EXISTS "production_card_line_order_mark_idx" ON "production_card_line"("order_id", "mark_no");

CREATE TABLE IF NOT EXISTS "card_operation" (
  "id" SERIAL PRIMARY KEY,
  "card_id" INTEGER NOT NULL REFERENCES "production_card"("card_id") ON DELETE CASCADE,
  "card_no" TEXT NOT NULL,
  "operation" TEXT NOT NULL,
  "machine_id" INTEGER,
  "machine_code" TEXT,
  "sequence" INTEGER NOT NULL,
  "planned_pcs" INTEGER NOT NULL,
  "planned_kg" DECIMAL(14,3)
);
CREATE INDEX IF NOT EXISTS "card_operation_card_id_idx" ON "card_operation"("card_id");
CREATE INDEX IF NOT EXISTS "card_operation_machine_id_idx" ON "card_operation"("machine_id");

CREATE TABLE IF NOT EXISTS "production_entry" (
  "entry_id" SERIAL PRIMARY KEY,
  "card_id" INTEGER,
  "card_no" TEXT,
  "card_line_id" INTEGER,
  "operation" TEXT NOT NULL,
  "machine_id" INTEGER NOT NULL,
  "machine_code" TEXT NOT NULL,
  "qty_made" INTEGER NOT NULL,
  "remark" TEXT,
  "unplanned" BOOLEAN NOT NULL DEFAULT false,
  "section_key" TEXT,
  "length_mm" INTEGER,
  "production_entries_id" INTEGER,
  "entered_by" TEXT,
  "entered_by_id" INTEGER,
  "entered_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "device" TEXT
);
CREATE INDEX IF NOT EXISTS "production_entry_card_line_idx" ON "production_entry"("card_line_id", "operation");
CREATE INDEX IF NOT EXISTS "production_entry_machine_at_idx" ON "production_entry"("machine_id", "entered_at");

CREATE TABLE IF NOT EXISTS "daily_exceptions" (
  "id" SERIAL PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "card_no" TEXT,
  "card_line_id" INTEGER,
  "entry_id" INTEGER,
  "machine_code" TEXT,
  "operation" TEXT,
  "section_key" TEXT,
  "length_mm" INTEGER,
  "pieces" INTEGER NOT NULL DEFAULT 0,
  "remark" TEXT,
  "status" TEXT NOT NULL DEFAULT 'OPEN',
  "cleared_by_name" TEXT,
  "cleared_at" TIMESTAMP(3),
  "clear_note" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "daily_exceptions_status_idx" ON "daily_exceptions"("status")
