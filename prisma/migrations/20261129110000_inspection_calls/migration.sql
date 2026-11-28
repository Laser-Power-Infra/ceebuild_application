-- Inspection call process (GM Puja Agarwal 28-11-2026): order fields, settings row, calls and lot
-- lines. Additive only.
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inspection_lead_days" INTEGER;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inspection_addressee" TEXT;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inspection_address" TEXT;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inspection_agency" TEXT;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inspection_to" TEXT;
ALTER TABLE "orders" ADD COLUMN IF NOT EXISTS "inspection_cc" TEXT;

CREATE TABLE IF NOT EXISTS "inspection_settings" (
  "id" INTEGER NOT NULL DEFAULT 1,
  "contact_person" TEXT,
  "contact_mobile" TEXT,
  "place" TEXT,
  "last_call_no" INTEGER NOT NULL DEFAULT 0,
  "last_call_fy" TEXT,
  "default_lead_days" INTEGER NOT NULL DEFAULT 10,
  "updated_by_name" TEXT,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inspection_settings_pkey" PRIMARY KEY ("id")
);

INSERT INTO "inspection_settings" ("id", "place")
VALUES (1, 'Ceebuild Company Private Limited, Clipcon Complex, NH-6 Dhulagore, Sankrail, Howrah 711302')
ON CONFLICT ("id") DO NOTHING;

CREATE TABLE IF NOT EXISTS "inspection_calls" (
  "id" SERIAL NOT NULL,
  "order_id" INTEGER NOT NULL,
  "call_no" TEXT,
  "call_date" DATE,
  "status" TEXT NOT NULL DEFAULT 'DRAFT',
  "readiness_date" DATE,
  "proposed_date" DATE,
  "lead_days" INTEGER,
  "place" TEXT,
  "contact_person" TEXT,
  "contact_mobile" TEXT,
  "addressee_name" TEXT,
  "addressee_address" TEXT,
  "agency" TEXT,
  "to_emails" TEXT,
  "cc_emails" TEXT,
  "planning_no" TEXT,
  "check_qap" BOOLEAN NOT NULL DEFAULT false,
  "check_calibration" BOOLEAN NOT NULL DEFAULT false,
  "calibration_valid_till" DATE,
  "check_packing" BOOLEAN NOT NULL DEFAULT false,
  "override_note" TEXT,
  "approved_by_name" TEXT,
  "approved_at" TIMESTAMP(3),
  "sent_mode" TEXT,
  "sent_date" DATE,
  "sent_by_name" TEXT,
  "scheduled_date" DATE,
  "inspector" TEXT,
  "inspected_date" DATE,
  "result_remarks" TEXT,
  "inspection_id" INTEGER,
  "micc_no" TEXT,
  "micc_date" DATE,
  "cancel_reason" TEXT,
  "remarks" TEXT,
  "created_by_id" INTEGER,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "inspection_calls_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inspection_calls_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS "inspection_calls_call_no_key" ON "inspection_calls"("call_no");
CREATE INDEX IF NOT EXISTS "inspection_calls_order_id_idx" ON "inspection_calls"("order_id");

CREATE TABLE IF NOT EXISTS "inspection_call_lines" (
  "id" SERIAL NOT NULL,
  "call_id" INTEGER NOT NULL,
  "mark_no" TEXT NOT NULL,
  "drawing_no" TEXT,
  "drawing_rev" TEXT,
  "section" TEXT,
  "section_key" TEXT,
  "rm_type" TEXT,
  "length_mm" INTEGER,
  "unit_wt_kg" DECIMAL(14,3),
  "bom_qty" INTEGER,
  "bom_kg" DECIMAL(16,3),
  "insp_qty" INTEGER NOT NULL,
  "insp_kg" DECIMAL(16,3),
  "accepted_qty" INTEGER,
  "rework_qty" INTEGER,
  "rework_reason" TEXT,
  CONSTRAINT "inspection_call_lines_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "inspection_call_lines_call_id_fkey" FOREIGN KEY ("call_id") REFERENCES "inspection_calls"("id") ON DELETE CASCADE ON UPDATE CASCADE
);

CREATE INDEX IF NOT EXISTS "inspection_call_lines_call_id_idx" ON "inspection_call_lines"("call_id");
