-- Indent / RM rules (Puja consolidated list 30-11-2026)
-- 1. Lengths rounded up to 10 mm, max bar 7 m (full-length members above it as single pieces): the default
ALTER TABLE "plan_settings" ALTER COLUMN "supplier_step_mm" SET DEFAULT 10;
ALTER TABLE "plan_settings" ALTER COLUMN "supplier_max_bar_mm" SET DEFAULT 7000;
-- 2. Supplier routing of new indent lines: sections the route supplier quoted go to it, the rest are local purchase
ALTER TABLE "plan_settings" ADD COLUMN IF NOT EXISTS "rm_route_supplier" TEXT NOT NULL DEFAULT 'Aanchal';
ALTER TABLE "plan_settings" ADD COLUMN IF NOT EXISTS "rm_local_purchaser" TEXT NOT NULL DEFAULT 'Avirup';
ALTER TABLE "plan_settings" ADD COLUMN IF NOT EXISTS "rm_blocked_suppliers" TEXT NOT NULL DEFAULT 'Sanjay Steel';
-- 4. Store stock kept out of planning ("Not to be cut – not as per drawing"), null = usable
ALTER TABLE "rm_store_stock" ADD COLUMN IF NOT EXISTS "not_to_cut" TEXT;
