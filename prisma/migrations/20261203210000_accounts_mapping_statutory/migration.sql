-- Accounts r3 (02-12-2026): order cost mapping (opening cost as on 01-12-2026, voucher tags, Tally cost centres),
-- receivables short-payment split + -7 day collection reminder, MSME day-45, bills on hold, payment intimation,
-- advances, stock statement / limit renewal; galvaniser + job-work bill match (WP5); statutory checks - GST
-- sales vs dispatch, purchases vs GSTR-2B upload, GST-TDS, TDS vs 26AS upload, 194C/J/Q, contractor PF/ESI gate,
-- ITC-04 1-year alerts (WP6). Additive only. Apply by hand after a pg_dump backup.

-- ---------------------------------------------------------------- settings (acc_settings, never constants)
INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('OPENING_COST_DATE', 'Opening cost - as on date (orders mapped backwards before it)', NULL, '2026-12-01', 'date', false, 'Puja 01-12-2026: opening cost as on 01-12-2026. App only or Tally journal too - pending decision (Accounts).'),
  ('VOUCHER_TAG_FROM', 'Voucher to order tagging from', NULL, '2026-12-01', 'date', false, 'Vouchers from this date are tagged / split to orders.'),
  ('SHORT_PAY_TOL_RS', 'Short-payment split - tolerance', 10, NULL, 'Rs', false, NULL),
  ('MSME_PAY_DAYS', 'MSME (micro / small) - pay within', 45, NULL, 'days', false, 'MSMED Act s.15 / 43B(h).'),
  ('MSME_AMBER_FROM_DAY', 'MSME bill amber on the due dates strip from day', 40, NULL, 'day', false, 'Puja: amber from day 40.'),
  ('STOCK_STATEMENT_DAY', 'Stock statement to bank - due day of the month (CC / OD accounts)', 10, NULL, 'day', true, 'Confirm with the bank sanction letter.'),
  ('LIMIT_RENEWAL_ALERT_DAYS', 'Bank limit renewal - alert before expiry', 60, NULL, 'days', false, NULL),
  ('ACC_REMINDER_DAYS_BEFORE', 'Accounts reminders - days before the due date (and on it)', NULL, '3,0', 'days', false, 'Puja: WhatsApp + app reminder 3 days before and on the date.'),
  ('GALV_BILL_BASIS', 'Galvaniser bill - weight basis (GALV / BLACK)', NULL, 'GALV', NULL, true, 'Pending from Puja (item 4): galvaniser billing weight basis.'),
  ('GALV_ZINC_LOSS_PCT', 'Galvaniser - allowed pick-up above norm', 0, NULL, '%', true, 'Interim 0 % loss, actuals in the ledger (Puja).'),
  ('GALV_SHORTAGE_RATE_PER_KG', 'Galvaniser shortage - value per kg deducted', NULL, NULL, 'Rs/kg', true, 'Pending: shortages show kg only until set.'),
  ('JOB_BILL_QTY_TOL_PCT', 'Galvaniser / job-work bill - qty tolerance', 1, NULL, '%', false, NULL),
  ('JOB_BILL_RATE_TOL_PCT', 'Galvaniser / job-work bill - rate tolerance', 1, NULL, '%', false, NULL),
  ('GST_MATCH_TOL_RS', 'GST checks (2B, sales) - value tolerance', 10, NULL, 'Rs', false, NULL),
  ('GST_SALES_QTY_TOL_PCT', 'Sales vs dispatch - kg tolerance', 1, NULL, '%', false, NULL),
  ('TDS_MATCH_TOL_RS', 'TDS / GST-TDS vs portal - tolerance', 10, NULL, 'Rs', false, NULL),
  ('TDS_194C_RATE_PCT', 'TDS 194C rate (company / firm contractor)', 2, NULL, '%', false, '1 % for individual / HUF - set per party.'),
  ('TDS_194C_SINGLE', 'TDS 194C - single payment above', 30000, NULL, 'Rs', false, NULL),
  ('TDS_194C_AGG', 'TDS 194C - FY aggregate above', 100000, NULL, 'Rs', false, NULL),
  ('TDS_194J_RATE_PCT', 'TDS 194J rate (professional / technical)', 10, NULL, '%', false, '2 % for technical services - set per party.'),
  ('TDS_194J_SINGLE', 'TDS 194J - FY threshold per party', 30000, NULL, 'Rs', false, NULL),
  ('TDS_194Q_RATE_PCT', 'TDS 194Q rate (purchase of goods)', 0.1, NULL, '%', false, NULL),
  ('TDS_194Q_AGG', 'TDS 194Q - FY purchases from a party above', 5000000, NULL, 'Rs', false, 'Only on the excess; applies when our turnover > 10 Cr.'),
  ('CONTRACTOR_ESI_APPLICABLE', 'Contractor ESI challan required (1 = yes)', 1, NULL, 'flag', false, NULL),
  ('ITC04_RETURN_DAYS', 'ITC-04 - inputs back from job worker within', 365, NULL, 'days', false, 'CGST s.143: inputs 1 year.'),
  ('PAYMENT_INTIMATION_AUTO_SEND', 'Payment intimation to vendors - send from the app (1 = on)', 0, NULL, 'flag', false, 'OFF by default: Send only logs would send.'),
  ('ITC04_ALERT_DAYS', 'ITC-04 - alert before the 1-year limit', 30, NULL, 'days', false, NULL)
ON CONFLICT ("key") DO NOTHING;

-- Collection follow-ups start 7 days before the due date (Puja: -7 days, due, +7/+15/+30). Only when unchanged.
UPDATE exec_settings SET value = '-7,0,7,15,30', updated_at = now() WHERE key = 'REMINDER_DAYS' AND value = '0,7,15,30';

-- ---------------------------------------------------------------- WP4 mapping
CREATE TABLE IF NOT EXISTS "acc_opening_costs" (
  "id"              SERIAL PRIMARY KEY,
  "order_id"        INT NOT NULL,
  "head"            TEXT NOT NULL,
  "as_on_date"      DATE NOT NULL,
  "amount"          NUMERIC(16,2) NOT NULL,
  "kg"              NUMERIC(16,3) NULL,
  "source"          TEXT NOT NULL DEFAULT 'APP',
  "basis"           TEXT NULL,
  "remarks"         TEXT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_opening_costs_key" ON "acc_opening_costs" ("order_id", "head", "as_on_date");

CREATE TABLE IF NOT EXISTS "acc_order_cost_centres" (
  "order_id"            INT PRIMARY KEY,
  "cost_centre"         TEXT NOT NULL,
  "requested_on"        DATE NULL,
  "created_in_tally_on" DATE NULL,
  "remarks"             TEXT NULL,
  "updated_by_name"     TEXT NULL,
  "updated_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------- WP4 receivables / payables / banking
CREATE TABLE IF NOT EXISTS "acc_receipt_splits" (
  "id"              SERIAL PRIMARY KEY,
  "party_name"      TEXT NOT NULL,
  "bill_ref"        TEXT NOT NULL,
  "order_id"        INT NULL,
  "bill_amount"     NUMERIC(16,2) NOT NULL,
  "received"        NUMERIC(16,2) NOT NULL DEFAULT 0,
  "tds"             NUMERIC(16,2) NULL,
  "gst_tds"         NUMERIC(16,2) NULL,
  "retention"       NUMERIC(16,2) NULL,
  "ld"              NUMERIC(16,2) NULL,
  "debit_note"      NUMERIC(16,2) NULL,
  "other"           NUMERIC(16,2) NULL,
  "other_note"      TEXT NULL,
  "remarks"         TEXT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_receipt_splits_key" ON "acc_receipt_splits" ("party_name", "bill_ref");

CREATE TABLE IF NOT EXISTS "acc_msme_vendors" (
  "id"              SERIAL PRIMARY KEY,
  "party_name"      TEXT NOT NULL,
  "udyam_no"        TEXT NULL,
  "category"        TEXT NOT NULL DEFAULT 'MICRO',
  "pay_days"        INT NULL,
  "remarks"         TEXT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_msme_vendors_party_key" ON "acc_msme_vendors" ("party_name");

CREATE TABLE IF NOT EXISTS "acc_bill_holds" (
  "id"               SERIAL PRIMARY KEY,
  "party_name"       TEXT NOT NULL,
  "bill_ref"         TEXT NOT NULL,
  "amount"           NUMERIC(16,2) NULL,
  "reason"           TEXT NOT NULL,
  "held_by_name"     TEXT NULL,
  "held_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "released_at"      TIMESTAMPTZ(6) NULL,
  "released_by_name" TEXT NULL,
  "release_note"     TEXT NULL
);
CREATE INDEX IF NOT EXISTS "acc_bill_holds_bill_idx" ON "acc_bill_holds" ("party_name", "bill_ref");

CREATE TABLE IF NOT EXISTS "acc_payment_intimations" (
  "id"              SERIAL PRIMARY KEY,
  "party_name"      TEXT NOT NULL,
  "amount"          NUMERIC(16,2) NOT NULL,
  "paid_on"         DATE NOT NULL,
  "pay_ref"         TEXT NULL,
  "bills"           TEXT NULL,
  "message"         TEXT NOT NULL,
  "to_mail"         TEXT NULL,
  "to_whatsapp"     TEXT NULL,
  "status"          TEXT NOT NULL DEFAULT 'DRAFT',
  "result"          TEXT NULL,
  "plan_line_id"    INT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "sent_at"         TIMESTAMPTZ(6) NULL
);

CREATE TABLE IF NOT EXISTS "acc_vendor_advances" (
  "id"              SERIAL PRIMARY KEY,
  "party_name"      TEXT NOT NULL,
  "order_id"        INT NULL,
  "po_ref"          TEXT NULL,
  "purpose"         TEXT NULL,
  "amount"          NUMERIC(16,2) NOT NULL,
  "paid_on"         DATE NOT NULL,
  "adjusted_amount" NUMERIC(16,2) NOT NULL DEFAULT 0,
  "adjusted_on"     DATE NULL,
  "adjust_ref"      TEXT NULL,
  "remarks"         TEXT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6) NULL
);

CREATE TABLE IF NOT EXISTS "acc_bank_submissions" (
  "id"              SERIAL PRIMARY KEY,
  "bank_account_id" INT NOT NULL,
  "kind"            TEXT NOT NULL,
  "period"          TEXT NOT NULL,
  "due_date"        DATE NOT NULL,
  "submitted_on"    DATE NULL,
  "file_key"        TEXT NULL,
  "file_name"       TEXT NULL,
  "remarks"         TEXT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_bank_submissions_key" ON "acc_bank_submissions" ("bank_account_id", "kind", "period");

-- ---------------------------------------------------------------- WP5 bill match decisions
CREATE TABLE IF NOT EXISTS "acc_bill_match_actions" (
  "id"                SERIAL PRIMARY KEY,
  "bill_key"          TEXT NOT NULL,
  "kind"              TEXT NOT NULL,
  "status_at_action"  TEXT NOT NULL,
  "action"            TEXT NOT NULL,
  "debit_note_amount" NUMERIC(16,2) NULL,
  "debit_note_ref"    TEXT NULL,
  "remarks"           TEXT NULL,
  "closed_at"         TIMESTAMPTZ(6) NULL,
  "created_by_name"   TEXT NULL,
  "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "acc_bill_match_actions_key_idx" ON "acc_bill_match_actions" ("bill_key");

-- ---------------------------------------------------------------- WP6 statutory uploads + contractor bills
CREATE TABLE IF NOT EXISTS "acc_stat_imports" (
  "id"              SERIAL PRIMARY KEY,
  "kind"            TEXT NOT NULL,
  "period"          TEXT NOT NULL,
  "file_name"       TEXT NULL,
  "file_key"        TEXT NULL,
  "row_count"       INT NOT NULL DEFAULT 0,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS "acc_stat_imports_kind_idx" ON "acc_stat_imports" ("kind", "period");

CREATE TABLE IF NOT EXISTS "acc_stat_import_lines" (
  "id"         SERIAL PRIMARY KEY,
  "import_id"  INT NOT NULL REFERENCES "acc_stat_imports"("id") ON DELETE CASCADE,
  "party_id"   TEXT NULL,
  "party_name" TEXT NULL,
  "doc_no"     TEXT NULL,
  "doc_date"   DATE NULL,
  "section"    TEXT NULL,
  "amount"     NUMERIC(16,2) NULL,
  "taxable"    NUMERIC(16,2) NULL,
  "tax"        NUMERIC(16,2) NULL
);
CREATE INDEX IF NOT EXISTS "acc_stat_import_lines_import_idx" ON "acc_stat_import_lines" ("import_id");

CREATE TABLE IF NOT EXISTS "acc_tds_party_sections" (
  "id"              SERIAL PRIMARY KEY,
  "party_name"      TEXT NOT NULL,
  "section"         TEXT NOT NULL,
  "rate_pct"        NUMERIC(8,3) NULL,
  "remarks"         TEXT NULL,
  "created_by_name" TEXT NULL,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_tds_party_sections_party_key" ON "acc_tds_party_sections" ("party_name");

CREATE TABLE IF NOT EXISTS "acc_contractor_bills" (
  "id"               SERIAL PRIMARY KEY,
  "party_id"         INT NOT NULL,
  "party_name"       TEXT NOT NULL,
  "bill_no"          TEXT NOT NULL,
  "bill_date"        DATE NOT NULL,
  "wage_month"       DATE NOT NULL,
  "amount"           NUMERIC(16,2) NOT NULL,
  "pf_challan_no"    TEXT NULL,
  "pf_amount"        NUMERIC(16,2) NULL,
  "pf_paid_on"       DATE NULL,
  "esi_challan_no"   TEXT NULL,
  "esi_amount"       NUMERIC(16,2) NULL,
  "esi_paid_on"      DATE NULL,
  "file_key"         TEXT NULL,
  "file_name"        TEXT NULL,
  "status"           TEXT NOT NULL DEFAULT 'PENDING',
  "decided_by_name"  TEXT NULL,
  "decided_at"       TIMESTAMPTZ(6) NULL,
  "override_reason"  TEXT NULL,
  "remarks"          TEXT NULL,
  "created_by_name"  TEXT NULL,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"       TIMESTAMPTZ(6) NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_contractor_bills_key" ON "acc_contractor_bills" ("party_id", "bill_no");

-- ---------------------------------------------------------------- in-app scheduler job (auto-send OFF)
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send) VALUES
  ('accounts-due-reminders', 'Accounts due reminders (MSME, bank, ITC-04, collections -7)', 'SCHEDULED', '5 9 * * *', TRUE,
   'MSME bills from day 40, stock statement / limit renewal, ITC-04 1-year limits, bills on hold, collections due in 7 days; 3 days before and on the date (read only).',
   'App mails / WhatsApps the list when auto-send is ON (default OFF)', 115, FALSE)
ON CONFLICT (job_key) DO NOTHING;
