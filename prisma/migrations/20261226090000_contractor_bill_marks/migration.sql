-- Contractor bill check with order mapping (Puja 19-12-2026): the fabrication contractor's bills (Maa Bhagabati, TM nos.)
-- and their mark-wise statements, loaded by the Maintenance job CONTRACTOR_BILLS. Every statement line is mapped to its
-- order by rules only (src/lib/accounts/contractorBillMap.ts); unclear lines stay "Fix" with the candidate orders.
-- Additive only.
CREATE TABLE IF NOT EXISTS "contractor_bill_docs" (
  "id" SERIAL PRIMARY KEY,
  "contractor" TEXT NOT NULL,
  "bill_no" TEXT NOT NULL,
  "bill_date" DATE NOT NULL,
  "period_from" DATE,
  "period_to" DATE,
  "kanta_kg" DECIMAL(16, 3),
  "statement_kg" DECIMAL(16, 3),
  "taxable" DECIMAL(16, 2),
  "gst" DECIMAL(16, 2),
  "total" DECIMAL(16, 2),
  "paid_on" DATE,
  "paid_amount" DECIMAL(16, 2),
  "has_statement" BOOLEAN NOT NULL DEFAULT true,
  "notes" TEXT,
  "file_name" TEXT,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "contractor_bill_docs_key" ON "contractor_bill_docs" ("contractor", "bill_no");

CREATE TABLE IF NOT EXISTS "contractor_bill_marks" (
  "id" SERIAL PRIMARY KEY,
  "bill_doc_id" INTEGER NOT NULL REFERENCES "contractor_bill_docs" ("id") ON DELETE CASCADE,
  "line_no" INTEGER NOT NULL,
  "line_date" DATE,
  "mark" TEXT NOT NULL,
  "section_type" TEXT,
  "size" TEXT,
  "length_mm" DECIMAL(12, 2),
  "nos" DECIMAL(14, 3),
  "kg" DECIMAL(16, 3),
  "rate" DECIMAL(10, 3),
  "amount" DECIMAL(16, 2),
  -- AUTO (one order by the rules) | FIX (several orders, candidates kept) | NOT_IN_BOM | MANUAL (picked on the Fix screen)
  "map_state" TEXT NOT NULL DEFAULT 'FIX',
  "order_id" INTEGER REFERENCES "orders" ("id"),
  "map_rule" TEXT,
  "candidates" JSONB NOT NULL DEFAULT '[]',
  "mapped_by_name" TEXT,
  "mapped_at" TIMESTAMPTZ,
  "created_by_name" TEXT,
  "created_at" TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "contractor_bill_marks_key" ON "contractor_bill_marks" ("bill_doc_id", "line_no");
CREATE INDEX IF NOT EXISTS "contractor_bill_marks_order_idx" ON "contractor_bill_marks" ("order_id");

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('CONTRACTOR_BILL_CUT_DAYS', 'Contractor bill – cutting of the mark looked for before the statement date', 60, NULL, 'days', false,
   'Puja 19-12-2026: a statement line whose mark is in several orders goes to the order with cutting of that section + length (production entry / register job) in this many days before the line date; still several = Fix')
ON CONFLICT ("key") DO NOTHING;
