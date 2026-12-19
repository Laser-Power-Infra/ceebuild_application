-- Contractor bill line checks (Puja 19-12-2026): was the steel with us for cutting (stock) and is the billed rate the
-- contract rate of the work the client drawing / route asks for (rate). Written by recheckContractorBills. Additive only.
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "stock_state" TEXT;
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "stock_note" TEXT;
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "rate_state" TEXT;
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "rate_expected" DECIMAL(10, 3);
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "rate_excess" DECIMAL(16, 2);
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "rate_note" TEXT;
ALTER TABLE "contractor_bill_marks" ADD COLUMN IF NOT EXISTS "checked_at" TIMESTAMPTZ;
