-- M14 item mapping (MD review 28-11-2026): drawing files linked to BOM lines and part validation by production
CREATE TABLE IF NOT EXISTS "drawing_files" (
  "id" SERIAL PRIMARY KEY,
  "kind" TEXT NOT NULL,
  "order_id" INTEGER,
  "approved_drawing_id" INTEGER,
  "drawing_no" TEXT NOT NULL,
  "basis_drawing_no" TEXT,
  "revision" TEXT NOT NULL DEFAULT '0',
  "sheet" TEXT,
  "marks" TEXT,
  "file_name" TEXT NOT NULL,
  "s3_key" TEXT NOT NULL,
  "mime_type" TEXT,
  "size_bytes" INTEGER,
  "status" TEXT NOT NULL DEFAULT 'CURRENT',
  "superseded_by_id" INTEGER,
  "source" TEXT NOT NULL DEFAULT 'UPLOAD',
  "order_document_id" INTEGER,
  "uploaded_by_id" INTEGER,
  "uploaded_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "drawing_files_order_document_id_key" ON "drawing_files"("order_document_id");
CREATE INDEX IF NOT EXISTS "drawing_files_drawing_no_idx" ON "drawing_files"("drawing_no");
CREATE INDEX IF NOT EXISTS "drawing_files_basis_drawing_no_idx" ON "drawing_files"("basis_drawing_no");
CREATE INDEX IF NOT EXISTS "drawing_files_order_id_idx" ON "drawing_files"("order_id");

CREATE TABLE IF NOT EXISTS "part_validations" (
  "id" SERIAL PRIMARY KEY,
  "order_id" INTEGER NOT NULL,
  "bom_upload_id" INTEGER NOT NULL,
  "bom_piece_id" INTEGER NOT NULL,
  "mark_no" TEXT,
  "section_key" TEXT,
  "length_mm" INTEGER,
  "total_qty" DECIMAL(14,3),
  "status" TEXT NOT NULL,
  "remark" TEXT,
  "before" JSONB,
  "drawing_refs" TEXT,
  "validated_by_id" INTEGER,
  "validated_by_name" TEXT,
  "validated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "part_validations_bom_piece_id_key" ON "part_validations"("bom_piece_id");
CREATE INDEX IF NOT EXISTS "part_validations_order_id_idx" ON "part_validations"("order_id");
CREATE INDEX IF NOT EXISTS "part_validations_bom_upload_id_idx" ON "part_validations"("bom_upload_id");
