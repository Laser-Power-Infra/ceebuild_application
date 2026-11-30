-- Indent "Ordered to" per line and the supplier length rule (Puja 28-11-2026)
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "ordered_to_kind" TEXT NOT NULL DEFAULT 'NOT_ORDERED';
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "ordered_to_name" TEXT;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "order_ref" TEXT;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "order_date" DATE;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "order_rate" DECIMAL(10,2);
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "ordered_bars" INTEGER;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "order_rev" TEXT;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "order_note" TEXT;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "ordered_by_name" TEXT;
ALTER TABLE "rm_indent_lines" ADD COLUMN IF NOT EXISTS "ordered_at" TIMESTAMP(3);
ALTER TABLE "plan_settings" ADD COLUMN IF NOT EXISTS "supplier_step_mm" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "plan_settings" ADD COLUMN IF NOT EXISTS "supplier_max_bar_mm" INTEGER NOT NULL DEFAULT 0;
