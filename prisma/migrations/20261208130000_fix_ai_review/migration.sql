-- AI-applied fixes are reviewed by Puja (06-12-2026: "wherever AI applied a fix, a remark for review from Puja shall be
-- available with remarks"). Additive only.
ALTER TABLE "fix_records" ADD COLUMN IF NOT EXISTS "ai_applied" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "fix_records" ADD COLUMN IF NOT EXISTS "review_remark" TEXT;
ALTER TABLE "fix_records" ADD COLUMN IF NOT EXISTS "reviewed_by_name" TEXT;
ALTER TABLE "fix_records" ADD COLUMN IF NOT EXISTS "reviewed_at" TIMESTAMPTZ(6);
CREATE INDEX IF NOT EXISTS "fix_records_ai_review_idx" ON "fix_records" ("ai_applied", "reviewed_at");
