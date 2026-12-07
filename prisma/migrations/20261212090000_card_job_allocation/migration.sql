-- Job allocation per production card stage (Puja 07-12-2026): before the work starts Satya allocates each stage
-- (card_operation row) of a production card to In-house labour or a Contractor (party master, vendor type
-- FAB_CONTRACTOR). Additive / idempotent; the app reads these columns with guarded raw SQL and shows
-- "Job allocation not set up yet" until this migration is applied (schema.prisma unchanged).

ALTER TABLE "card_operation" ADD COLUMN IF NOT EXISTS "job_to" TEXT;
ALTER TABLE "card_operation" ADD COLUMN IF NOT EXISTS "job_contractor_party_id" INTEGER;
ALTER TABLE "card_operation" ADD COLUMN IF NOT EXISTS "job_set_by" TEXT;
ALTER TABLE "card_operation" ADD COLUMN IF NOT EXISTS "job_set_at" TIMESTAMPTZ(6);

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'card_operation_job_to_chk') THEN
    ALTER TABLE "card_operation" ADD CONSTRAINT "card_operation_job_to_chk" CHECK ("job_to" IS NULL OR "job_to" IN ('INHOUSE', 'CONTRACTOR'));
  END IF;
END $$;
