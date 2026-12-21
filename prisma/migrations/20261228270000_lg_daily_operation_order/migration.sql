-- Legacy daily operations -> orders by GI challan (Puja 21-12-2026 "k"): app order + how the link was found. Additive.
ALTER TABLE "lg_daily_operation" ADD COLUMN IF NOT EXISTS "order_id" INTEGER;
ALTER TABLE "lg_daily_operation" ADD COLUMN IF NOT EXISTS "link_basis" TEXT;
CREATE INDEX IF NOT EXISTS "lg_daily_operation_app_order" ON "lg_daily_operation" ("order_id", "op_date");
