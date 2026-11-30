-- Offer-stage assembly / BOM and quoted vs approved drawing (Puja 30-11, P2).
-- Drawing capture also works against a docket item (offer stage): order_id becomes optional (a relaxation,
-- existing rows keep their order), item_id / item_bom_id added. Generated drawings likewise.
ALTER TABLE "drawing_captures" ALTER COLUMN "order_id" DROP NOT NULL;
ALTER TABLE "drawing_captures" ADD COLUMN IF NOT EXISTS "item_id" INTEGER;
ALTER TABLE "drawing_captures" ADD COLUMN IF NOT EXISTS "item_bom_id" INTEGER;
CREATE INDEX IF NOT EXISTS "drawing_captures_item_id_idx" ON "drawing_captures"("item_id");
ALTER TABLE "generated_drawings" ALTER COLUMN "order_id" DROP NOT NULL;
ALTER TABLE "generated_drawings" ADD COLUMN IF NOT EXISTS "item_id" INTEGER;
CREATE INDEX IF NOT EXISTS "generated_drawings_item_id_idx" ON "generated_drawings"("item_id");

CREATE TABLE IF NOT EXISTS "quote_drawing_checks" (
  "id" SERIAL PRIMARY KEY,
  "order_id" INTEGER NOT NULL,
  "approved_upload_id" INTEGER,
  "item_bom_ids" JSONB NOT NULL,
  "scope_diff" BOOLEAN NOT NULL DEFAULT false,
  "price_diff" BOOLEAN NOT NULL DEFAULT false,
  "delta_kg" DECIMAL(16,3),
  "price_impact_rs" DECIMAL(16,2),
  "summary" TEXT NOT NULL,
  "result" JSONB NOT NULL,
  "computed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "quote_drawing_checks_order_id_key" ON "quote_drawing_checks"("order_id");
