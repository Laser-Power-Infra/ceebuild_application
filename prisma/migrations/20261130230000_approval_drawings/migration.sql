-- Drawings for approval (30-11-2026): our GA drawing submitted to the client, drawing_files kind
-- FOR_APPROVAL, with its approval status. Additive only.
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "item_id" INTEGER;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "item_bom_id" INTEGER;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "item_key" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "approval_status" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "submitted_at" TIMESTAMP(3);
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "submitted_to" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "submitted_by_name" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "client_approval_ref" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "client_approval_date" DATE;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "approval_remarks" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "approved_file_id" INTEGER;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "approval_by_name" TEXT;
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "approval_at" TIMESTAMP(3);
ALTER TABLE "drawing_files" ADD COLUMN IF NOT EXISTS "meta" JSONB;
CREATE INDEX IF NOT EXISTS "drawing_files_item_id_idx" ON "drawing_files"("item_id");
CREATE INDEX IF NOT EXISTS "drawing_files_kind_approval_status_idx" ON "drawing_files"("kind", "approval_status");
