-- Finish of an offer line (Puja 30-11-2026): never defaulted to galvanised
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS "finish" TEXT;
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS "finish_source" TEXT;
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS "finish_note" TEXT;
-- BOM costing flags are set from the item finish on every create path, so the column defaults are no longer galvanised
ALTER TABLE "item_boms" ALTER COLUMN "galvanised" SET DEFAULT false;
ALTER TABLE "item_boms" ALTER COLUMN "billing_basis" SET DEFAULT 'BLACK';
