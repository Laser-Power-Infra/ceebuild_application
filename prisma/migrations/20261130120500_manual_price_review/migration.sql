-- Costing screen fix 1 (Puja 28-11): Admin Approve / Reject with remarks on manual (typed) prices, who and when.
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS "price_review" TEXT;
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS "price_review_remarks" TEXT;
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS "price_approved_at" TIMESTAMP(3);
UPDATE "iteam-table" SET "price_review" = 'APPROVED' WHERE "price_approved_by" IS NOT NULL AND "price_review" IS NULL;
