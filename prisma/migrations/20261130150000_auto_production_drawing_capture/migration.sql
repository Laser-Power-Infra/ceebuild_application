-- Auto-mapped daily production entry, combined job cards, drawing to BOM capture, generated drawings
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "log_id" INTEGER;
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "job_line_id" INTEGER;
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "section_key" TEXT;
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "length_mm" INTEGER;
ALTER TABLE "production_entries" ADD COLUMN IF NOT EXISTS "auto_mapped" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "production_cards" ADD COLUMN IF NOT EXISTS "combined_no" TEXT;

CREATE TABLE IF NOT EXISTS "production_logs" (
  "id" SERIAL PRIMARY KEY,
  "entry_date" DATE NOT NULL,
  "shift" TEXT NOT NULL DEFAULT 'A',
  "machine_id" INTEGER NOT NULL,
  "operation" TEXT NOT NULL,
  "section_key" TEXT NOT NULL,
  "section_label" TEXT,
  "length_mm" INTEGER NOT NULL,
  "pieces" INTEGER NOT NULL,
  "allocated" INTEGER NOT NULL DEFAULT 0,
  "excess" INTEGER NOT NULL DEFAULT 0,
  "excess_stock_id" INTEGER,
  "split_edited" BOOLEAN NOT NULL DEFAULT false,
  "operator_name" TEXT,
  "remarks" TEXT,
  "created_by_id" INTEGER,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "production_logs_entry_date_idx" ON "production_logs"("entry_date");

CREATE TABLE IF NOT EXISTS "drawing_captures" (
  "id" SERIAL PRIMARY KEY,
  "order_id" INTEGER NOT NULL,
  "document_id" INTEGER,
  "file_name" TEXT NOT NULL,
  "s3_key" TEXT,
  "mime_type" TEXT,
  "status" TEXT NOT NULL DEFAULT 'UPLOADED',
  "template" TEXT,
  "ai_model" TEXT,
  "ai_error" TEXT,
  "capture" JSONB,
  "params" JSONB,
  "sets" INTEGER,
  "bom" JSONB,
  "rev" INTEGER NOT NULL DEFAULT 0,
  "superseded_by_id" INTEGER,
  "validated_by_name" TEXT,
  "validated_at" TIMESTAMP(3),
  "validate_remarks" TEXT,
  "released_by_name" TEXT,
  "released_at" TIMESTAMP(3),
  "bom_upload_id" INTEGER,
  "created_by_id" INTEGER,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "drawing_captures_order_id_idx" ON "drawing_captures"("order_id");

CREATE TABLE IF NOT EXISTS "generated_drawings" (
  "id" SERIAL PRIMARY KEY,
  "capture_id" INTEGER NOT NULL,
  "order_id" INTEGER NOT NULL,
  "kind" TEXT NOT NULL,
  "mark_no" TEXT,
  "drawing_no" TEXT NOT NULL,
  "rev" INTEGER NOT NULL DEFAULT 0,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "data" JSONB NOT NULL,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "superseded_at" TIMESTAMP(3)
);
CREATE INDEX IF NOT EXISTS "generated_drawings_order_id_mark_no_idx" ON "generated_drawings"("order_id", "mark_no");
CREATE INDEX IF NOT EXISTS "generated_drawings_capture_id_idx" ON "generated_drawings"("capture_id");
