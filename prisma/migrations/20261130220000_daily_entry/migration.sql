-- Daily production entry on the phone (Puja 30-11, items 10 + 6). New table only (additive).
CREATE TABLE IF NOT EXISTS "daily_production_entries" (
  "id" SERIAL PRIMARY KEY,
  "entry_date" DATE NOT NULL,
  "shift" TEXT NOT NULL DEFAULT 'A',
  "machine_id" INTEGER NOT NULL,
  "operation" TEXT NOT NULL,
  "order_id" INTEGER NOT NULL,
  "section_key" TEXT,
  "section_label" TEXT,
  "length_mm" INTEGER NOT NULL,
  "pieces" INTEGER NOT NULL,
  "source" TEXT NOT NULL DEFAULT 'NEW_BAR',
  "stock_id" INTEGER,
  "operator_name" TEXT,
  "remarks" TEXT,
  "photo_key" TEXT,
  "photo_name" TEXT,
  "status" TEXT NOT NULL DEFAULT 'MAPPED',
  "basis" TEXT NOT NULL DEFAULT 'PLAN',
  "manual_mark_no" TEXT,
  "log_id" INTEGER,
  "allocated" INTEGER NOT NULL DEFAULT 0,
  "excess" INTEGER NOT NULL DEFAULT 0,
  "mapped_at" TIMESTAMP(3),
  "mapped_by_name" TEXT,
  "map_note" TEXT,
  "created_by_id" INTEGER,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "daily_production_entries_entry_date_idx" ON "daily_production_entries"("entry_date");
CREATE INDEX IF NOT EXISTS "daily_production_entries_order_id_status_idx" ON "daily_production_entries"("order_id", "status");
