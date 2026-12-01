-- QA records and calibration register (Puja 01-12-2026, mail 4 msgs 3-5, Satya's request for QC formats).
-- Missing tests / records are flagged "TO BE ARRANGED" (derived from these tables, never a production block).
-- Additive only.

-- One inspection / test record (F-format) against an order and a lot. Uploading the matching record
-- closes the lot's TO BE ARRANGED flag.
CREATE TABLE IF NOT EXISTS "qa_records" (
    "id" SERIAL PRIMARY KEY,
    "order_id" INTEGER,
    "form" TEXT NOT NULL,
    "qap_sl" TEXT,
    "lot_type" TEXT NOT NULL,
    "lot_id" INTEGER,
    "lot_label" TEXT,
    "stage" TEXT,
    "mark_no" TEXT,
    "record_date" DATE NOT NULL,
    "report_no" TEXT,
    "result" TEXT,
    "data" JSONB NOT NULL DEFAULT '{}',
    "remarks" TEXT,
    "file_key" TEXT,
    "file_name" TEXT,
    "voided_at" TIMESTAMP(3),
    "void_reason" TEXT,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "qa_records_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "qa_records_order_id_idx" ON "qa_records" ("order_id");
CREATE INDEX IF NOT EXISTS "qa_records_lot_idx" ON "qa_records" ("lot_type", "lot_id");

-- Instrument calibration register F-09.
CREATE TABLE IF NOT EXISTS "qa_instruments" (
    "id" SERIAL PRIMARY KEY,
    "name" TEXT NOT NULL,
    "instrument_no" TEXT NOT NULL,
    "range_text" TEXT,
    "least_count" TEXT,
    "calibration_date" DATE,
    "due_date" DATE,
    "agency" TEXT,
    "cert_key" TEXT,
    "cert_name" TEXT,
    "location" TEXT,
    "active" BOOLEAN NOT NULL DEFAULT TRUE,
    "remarks" TEXT,
    "updated_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "qa_instruments_instrument_no_key" ON "qa_instruments" ("instrument_no");

-- Document no. / revision as issued to the purchaser when it differs from the app numbering
-- (e.g. LCC: CB/QAP/MSDSS/001 Rev 3).
ALTER TABLE "order_qap_revisions" ADD COLUMN IF NOT EXISTS "issued_ref" TEXT
