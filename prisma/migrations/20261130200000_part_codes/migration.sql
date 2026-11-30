-- Common part codes (Puja 30-11, item 24): one part code per identical part geometry across marks and orders.
-- New tables only (additive).
CREATE TABLE IF NOT EXISTS "part_codes" (
  "id" SERIAL PRIMARY KEY,
  "code" TEXT NOT NULL,
  "geometry_key" TEXT NOT NULL,
  "section_key" TEXT NOT NULL,
  "section" TEXT,
  "grade" TEXT,
  "length_mm" INTEGER NOT NULL,
  "features" JSONB NOT NULL DEFAULT '[]',
  "status" TEXT NOT NULL DEFAULT 'SUGGESTED',
  "note" TEXT,
  "drawing_file_id" INTEGER,
  "drawing_no" TEXT,
  "confirmed_by_id" INTEGER,
  "confirmed_by_name" TEXT,
  "confirmed_at" TIMESTAMP(3),
  "split_by_name" TEXT,
  "split_at" TIMESTAMP(3),
  "split_reason" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "part_codes_code_key" ON "part_codes"("code");
CREATE INDEX IF NOT EXISTS "part_codes_geometry_key_idx" ON "part_codes"("geometry_key");
CREATE INDEX IF NOT EXISTS "part_codes_status_idx" ON "part_codes"("status");

CREATE TABLE IF NOT EXISTS "part_code_marks" (
  "id" SERIAL PRIMARY KEY,
  "part_code_id" INTEGER NOT NULL REFERENCES "part_codes"("id") ON DELETE CASCADE,
  "order_id" INTEGER NOT NULL,
  "bom_piece_id" INTEGER,
  "mark_no" TEXT NOT NULL,
  "length_mm" INTEGER NOT NULL,
  "drawing_no" TEXT,
  "drawing_rev" TEXT,
  "status" TEXT NOT NULL DEFAULT 'SUGGESTED',
  "reason" TEXT,
  "confirmed_by_name" TEXT,
  "confirmed_at" TIMESTAMP(3),
  "ended_by_name" TEXT,
  "ended_at" TIMESTAMP(3),
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS "part_code_marks_part_code_id_idx" ON "part_code_marks"("part_code_id");
CREATE INDEX IF NOT EXISTS "part_code_marks_order_id_mark_no_idx" ON "part_code_marks"("order_id", "mark_no");
