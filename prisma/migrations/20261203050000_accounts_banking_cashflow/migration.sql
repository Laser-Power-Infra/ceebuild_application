-- Accounts area (spec 02-12-2026 §2 "Accounts dashboard", §7C due dates strip, budget + 13-week cash flow,
-- inter-company, statutory licences & insurance). Additive only. No bank account numbers are stored anywhere.
-- The "Accounts" role needs no DDL (users.role is free text, see 20261129130000_production_role).

-- ---- settings (key / value; NULL value + pending_input = waiting for management)
CREATE TABLE IF NOT EXISTS "acc_settings" (
  "key"             TEXT PRIMARY KEY,
  "label"           TEXT NOT NULL,
  "num_value"       DECIMAL(18,4),
  "text_value"      TEXT,
  "unit"            TEXT,
  "pending_input"   BOOLEAN NOT NULL DEFAULT false,
  "note"            TEXT,
  "updated_by_name" TEXT,
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('MIN_CASH_LEVEL', 'Minimum cash level to keep', NULL, NULL, 'Rs', true, 'Pending input from management (02-12-2026). Until set, no week is red.'),
  ('BUDGET_FY_START_MONTH', 'Budget period – first month of the financial year', 4, NULL, 'month no.', true, 'FY April–March assumed; confirm with management.'),
  ('BUDGET_APPROVER', 'Budget approver', NULL, 'Deepakji (to confirm)', NULL, true, 'Pending input from management.'),
  ('PAYMENT_PLAN_APPROVER', 'Weekly payment plan approver (checker)', NULL, 'Puja Agarwal', NULL, false, 'Maker-checker: the approver must be an Admin and not the preparer.'),
  ('BUDGET_VARIANCE_PCT', 'Budget vs actual – flag variance above', 10, NULL, '%', false, NULL),
  ('BG_EXPIRY_ALERT_DAYS', 'BG / PBG / LC expiry alert', 30, NULL, 'days', false, NULL),
  ('LICENCE_ALERT_DAYS', 'Licence / insurance renewal alerts', NULL, '90,60,30', 'days', false, NULL),
  ('MGMT_ALERT_DAYS', 'Licence / insurance – management view from', 15, NULL, 'days', false, NULL),
  ('DUE_STRIP_DAYS', 'Due dates strip – look ahead', 14, NULL, 'days', false, NULL),
  ('RED_WEEK_ALERT_WEEKS', 'WhatsApp alert when a red week falls within', 4, NULL, 'weeks', false, NULL),
  ('CASH_ALERT_AUTO_SEND', 'Cash alert – n8n may send WhatsApp (1 = on)', 0, NULL, 'flag', false, 'OFF by default: the endpoint reports would_send only.'),
  ('THREE_WAY_QTY_TOL_PCT', 'Three-way match – qty tolerance', 1, NULL, '%', false, NULL),
  ('THREE_WAY_RATE_TOL_PCT', 'Three-way match – rate tolerance', 1, NULL, '%', false, NULL),
  ('DEFAULT_COLLECTION_DAYS', 'Collection days when a client has no payment history', 45, NULL, 'days', false, 'Finance: 45 days LC / MSME.'),
  ('RM_CREDIT_DAYS', 'RM supplier credit days (committed RM outflow)', 0, NULL, 'days', true, 'Confirm supplier terms.'),
  ('CASH_RM_RATE_PER_KG', 'RM rate for to-buy indent lines (incl. GST)', NULL, NULL, 'Rs/kg', true, 'Pending: to-buy RM is left out of the cash flow until set.'),
  ('CASH_SALARY_MONTHLY', 'Salaries + wages per month', NULL, NULL, 'Rs', true, 'Pending input.'),
  ('SALARY_PAY_DAY', 'Salary pay day of the month', 7, NULL, 'day', false, NULL),
  ('CASH_JOBWORK_WEEKLY', 'Job work / contractor payments per week', NULL, NULL, 'Rs', true, 'Pending input.'),
  ('SCENARIO_BEST_DELAY_DAYS', 'Scenario best – collections earlier by', 7, NULL, 'days', false, NULL),
  ('SCENARIO_WORST_DELAY_DAYS', 'Scenario worst – collections later by', 21, NULL, 'days', false, NULL),
  ('SCENARIO_WORST_INFLOW_PCT', 'Scenario worst – share of inflows that come', 80, NULL, '%', false, NULL),
  ('BANK_RECON_DATE_TOL_DAYS', 'Bank reconciliation – date tolerance', 3, NULL, 'days', false, NULL),
  ('GROUP_MIN_VA_PCT', 'Group price check – minimum VA % (when the company has none)', 8, NULL, '%', false, 'Default VA 12 %, minimum 8 % (Puja 30-11).')
ON CONFLICT ("key") DO NOTHING;

-- ---- banking: bank accounts / limits (NO account numbers – a short name only)
CREATE TABLE IF NOT EXISTS "acc_bank_accounts" (
  "id"               SERIAL PRIMARY KEY,
  "name"             TEXT NOT NULL,
  "bank"             TEXT NOT NULL,
  "kind"             TEXT NOT NULL DEFAULT 'CURRENT',
  "sanctioned_limit" DECIMAL(16,2),
  "interest_pct"     DECIMAL(8,3),
  "emi_amount"       DECIMAL(16,2),
  "emi_day"          INTEGER,
  "limit_expiry"     DATE,
  "tally_ledger"     TEXT,
  "active"           BOOLEAN NOT NULL DEFAULT true,
  "remarks"          TEXT,
  "created_by_name"  TEXT,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"       TIMESTAMPTZ(6)
);

CREATE TABLE IF NOT EXISTS "acc_bank_balances" (
  "id"              SERIAL PRIMARY KEY,
  "bank_account_id" INTEGER NOT NULL,
  "as_of"           DATE NOT NULL,
  "balance"         DECIMAL(16,2) NOT NULL,
  "source"          TEXT NOT NULL DEFAULT 'MANUAL',
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_bank_balances_key" ON "acc_bank_balances" ("bank_account_id", "as_of");

-- BG / PBG / ABG issued by our bank, LC received / opened, BOE under an LC, bill discounting, MSME VBD.
CREATE TABLE IF NOT EXISTS "acc_bank_instruments" (
  "id"                SERIAL PRIMARY KEY,
  "kind"              TEXT NOT NULL,
  "order_id"          INTEGER,
  "order_security_id" INTEGER,
  "parent_id"         INTEGER,
  "ref_no"            TEXT,
  "bank"              TEXT,
  "bank_account_id"   INTEGER,
  "counterparty"      TEXT,
  "amount"            DECIMAL(16,2) NOT NULL DEFAULT 0,
  "margin_amount"     DECIMAL(16,2),
  "issue_date"        DATE,
  "expiry_date"       DATE,
  "claim_expiry_date" DATE,
  "due_date"          DATE,
  "fund_date"         DATE,
  "status"            TEXT NOT NULL DEFAULT 'ACTIVE',
  "boe_status"        TEXT,
  "placeholder"       BOOLEAN NOT NULL DEFAULT false,
  "follow_up_owner"   TEXT,
  "follow_up_due"     TIMESTAMPTZ(6),
  "follow_up_note"    TEXT,
  "remarks"           TEXT,
  "created_by_name"   TEXT,
  "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"        TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_bank_instruments_order_idx" ON "acc_bank_instruments" ("order_id");
CREATE INDEX IF NOT EXISTS "acc_bank_instruments_parent_idx" ON "acc_bank_instruments" ("parent_id");

CREATE TABLE IF NOT EXISTS "acc_bank_charges" (
  "id"              SERIAL PRIMARY KEY,
  "charge_date"     DATE NOT NULL,
  "bank_account_id" INTEGER,
  "instrument_id"   INTEGER,
  "order_id"        INTEGER,
  "kind"            TEXT NOT NULL DEFAULT 'OTHER',
  "amount"          DECIMAL(16,2) NOT NULL,
  "gst_amount"      DECIMAL(16,2),
  "narration"       TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_bank_charges_order_idx" ON "acc_bank_charges" ("order_id");

CREATE TABLE IF NOT EXISTS "acc_bank_statement_lines" (
  "id"              SERIAL PRIMARY KEY,
  "bank_account_id" INTEGER NOT NULL,
  "txn_date"        DATE NOT NULL,
  "narration"       TEXT,
  "ref"             TEXT,
  "debit"           DECIMAL(16,2),
  "credit"          DECIMAL(16,2),
  "status"          TEXT NOT NULL DEFAULT 'UNMATCHED',
  "matched_kind"    TEXT,
  "matched_ref"     TEXT,
  "remark"          TEXT,
  "import_batch"    TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_bank_statement_lines_acct_idx" ON "acc_bank_statement_lines" ("bank_account_id", "txn_date");

-- ---- weekly payment plan (maker = Accounts, checker = Puja)
CREATE TABLE IF NOT EXISTS "acc_payment_plans" (
  "id"               SERIAL PRIMARY KEY,
  "week_start"       DATE NOT NULL,
  "status"           TEXT NOT NULL DEFAULT 'DRAFT',
  "prepared_by_name" TEXT,
  "prepared_by_id"   INTEGER,
  "submitted_at"     TIMESTAMPTZ(6),
  "approved_by_name" TEXT,
  "approved_at"      TIMESTAMPTZ(6),
  "decision_remark"  TEXT,
  "created_at"       TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_payment_plans_week_key" ON "acc_payment_plans" ("week_start");

CREATE TABLE IF NOT EXISTS "acc_payment_plan_lines" (
  "id"               SERIAL PRIMARY KEY,
  "plan_id"          INTEGER NOT NULL REFERENCES "acc_payment_plans"("id") ON DELETE CASCADE,
  "party"            TEXT NOT NULL,
  "bill_ref"         TEXT,
  "bill_date"        DATE,
  "due_date"         DATE,
  "category"         TEXT NOT NULL DEFAULT 'SUPPLIER',
  "amount_due"       DECIMAL(16,2),
  "proposed_amount"  DECIMAL(16,2) NOT NULL,
  "approved_amount"  DECIMAL(16,2),
  "three_way_status" TEXT,
  "priority"         TEXT NOT NULL DEFAULT 'NORMAL',
  "paid_date"        DATE,
  "paid_amount"      DECIMAL(16,2),
  "remarks"          TEXT,
  "deleted_at"       TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_payment_plan_lines_plan_idx" ON "acc_payment_plan_lines" ("plan_id");

-- ---- budget (annual, by month / head / segment; versions BUDGET, LE_Q1..LE_Q4)
CREATE TABLE IF NOT EXISTS "acc_budget_lines" (
  "id"              SERIAL PRIMARY KEY,
  "fy"              TEXT NOT NULL,
  "version"         TEXT NOT NULL DEFAULT 'BUDGET',
  "month"           DATE NOT NULL,
  "head"            TEXT NOT NULL,
  "segment"         TEXT NOT NULL DEFAULT '',
  "amount"          DECIMAL(16,2),
  "qty_mt"          DECIMAL(14,3),
  "remarks"         TEXT,
  "updated_by_name" TEXT,
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_budget_lines_key" ON "acc_budget_lines" ("fy", "version", "month", "head", "segment");

CREATE TABLE IF NOT EXISTS "acc_budget_versions" (
  "id"               SERIAL PRIMARY KEY,
  "fy"               TEXT NOT NULL,
  "version"          TEXT NOT NULL,
  "status"           TEXT NOT NULL DEFAULT 'DRAFT',
  "approved_by_name" TEXT,
  "approved_at"      TIMESTAMPTZ(6),
  "remarks"          TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_budget_versions_key" ON "acc_budget_versions" ("fy", "version");

-- ---- 13-week cash flow: manual items (capex, releases, loans, others) + weekly snapshots (forecast vs actual)
CREATE TABLE IF NOT EXISTS "acc_cash_items" (
  "id"              SERIAL PRIMARY KEY,
  "item_date"       DATE NOT NULL,
  "direction"       TEXT NOT NULL,
  "category"        TEXT NOT NULL,
  "party"           TEXT,
  "amount"          DECIMAL(16,2) NOT NULL,
  "recurrence"      TEXT NOT NULL DEFAULT 'NONE',
  "until_date"      DATE,
  "scenario"        TEXT NOT NULL DEFAULT 'ALL',
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);

CREATE TABLE IF NOT EXISTS "acc_cash_snapshots" (
  "id"              SERIAL PRIMARY KEY,
  "week_start"      DATE NOT NULL,
  "scenario"        TEXT NOT NULL DEFAULT 'BASE',
  "opening"         DECIMAL(16,2),
  "weeks"           JSONB NOT NULL DEFAULT '[]',
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_cash_snapshots_key" ON "acc_cash_snapshots" ("week_start", "scenario");

-- ---- statutory licences, insurance, compliance calendar
CREATE TABLE IF NOT EXISTS "acc_licences" (
  "id"              SERIAL PRIMARY KEY,
  "category"        TEXT NOT NULL DEFAULT 'LICENCE',
  "name"            TEXT NOT NULL,
  "authority"       TEXT,
  "licence_no"      TEXT,
  "issue_date"      DATE,
  "expiry_date"     DATE,
  "owner"           TEXT,
  "renewal_steps"   TEXT,
  "file_key"        TEXT,
  "file_name"       TEXT,
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);

CREATE TABLE IF NOT EXISTS "acc_insurance_policies" (
  "id"              SERIAL PRIMARY KEY,
  "kind"            TEXT NOT NULL,
  "insurer"         TEXT,
  "policy_no"       TEXT,
  "sum_insured"     DECIMAL(16,2),
  "premium"         DECIMAL(16,2),
  "start_date"      DATE,
  "expiry_date"     DATE,
  "location"        TEXT,
  "transit_limit"   DECIMAL(16,2),
  "owner"           TEXT,
  "file_key"        TEXT,
  "file_name"       TEXT,
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);

CREATE TABLE IF NOT EXISTS "acc_insurance_value_checks" (
  "id"              SERIAL PRIMARY KEY,
  "policy_id"       INTEGER NOT NULL,
  "month"           DATE NOT NULL,
  "value_at_risk"   DECIMAL(16,2) NOT NULL,
  "basis"           TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_insurance_value_checks_key" ON "acc_insurance_value_checks" ("policy_id", "month");

CREATE TABLE IF NOT EXISTS "acc_insurance_claims" (
  "id"              SERIAL PRIMARY KEY,
  "policy_id"       INTEGER NOT NULL,
  "claim_date"      DATE NOT NULL,
  "incident"        TEXT NOT NULL,
  "order_id"        INTEGER,
  "amount_claimed"  DECIMAL(16,2),
  "amount_settled"  DECIMAL(16,2),
  "status"          TEXT NOT NULL DEFAULT 'OPEN',
  "settled_date"    DATE,
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);

CREATE TABLE IF NOT EXISTS "acc_compliance_items" (
  "id"          SERIAL PRIMARY KEY,
  "code"        TEXT NOT NULL UNIQUE,
  "name"        TEXT NOT NULL,
  "frequency"   TEXT NOT NULL,
  "due_day"     INTEGER NOT NULL,
  "due_months"  TEXT,
  "owner"       TEXT,
  "est_amount"  DECIMAL(16,2),
  "active"      BOOLEAN NOT NULL DEFAULT true,
  "remarks"     TEXT
);

-- Statutory due dates (Indian law, standard): monthly due day; QUARTERLY / HALF_YEARLY / YEARLY use due_months.
INSERT INTO "acc_compliance_items" ("code", "name", "frequency", "due_day", "due_months", "owner") VALUES
  ('TDS_PAY', 'TDS / TCS deposit', 'MONTHLY', 7, NULL, 'Accounts'),
  ('GSTR1', 'GSTR-1', 'MONTHLY', 11, NULL, 'Accounts'),
  ('PF_ESI', 'PF / ESI deposit (own + contractor check)', 'MONTHLY', 15, NULL, 'Accounts'),
  ('GSTR3B', 'GSTR-3B + GST payment', 'MONTHLY', 20, NULL, 'Accounts'),
  ('PT', 'Professional tax', 'MONTHLY', 21, NULL, 'Accounts'),
  ('TDS_RETURN', 'TDS return (24Q / 26Q)', 'QUARTERLY', 31, '7,10,1,5', 'Accounts'),
  ('ITC04', 'ITC-04 (job work challans)', 'HALF_YEARLY', 25, '4,10', 'Accounts'),
  ('ADV_TAX', 'Advance tax', 'QUARTERLY', 15, '6,9,12,3', 'Accounts'),
  ('GSTR9', 'GSTR-9 / 9C annual return', 'YEARLY', 31, '12', 'Accounts'),
  ('ITR', 'Income tax return (audit case)', 'YEARLY', 31, '10', 'Accounts')
ON CONFLICT ("code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "acc_compliance_filings" (
  "id"              SERIAL PRIMARY KEY,
  "item_id"         INTEGER NOT NULL,
  "period"          TEXT NOT NULL,
  "due_date"        DATE NOT NULL,
  "filed_on"        DATE,
  "ack_no"          TEXT,
  "amount"          DECIMAL(16,2),
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_compliance_filings_key" ON "acc_compliance_filings" ("item_id", "period");

-- ---- inter-company (group companies)
CREATE TABLE IF NOT EXISTS "acc_group_companies" (
  "id"              SERIAL PRIMARY KEY,
  "code"            TEXT NOT NULL UNIQUE,
  "name"            TEXT NOT NULL,
  "gstin"           TEXT,
  "pricing_basis"   TEXT,
  "min_va_pct"      DECIMAL(6,2),
  "aliases"         TEXT,
  "active"          BOOLEAN NOT NULL DEFAULT true,
  "remarks"         TEXT,
  "updated_by_name" TEXT,
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

INSERT INTO "acc_group_companies" ("code", "name", "aliases", "remarks") VALUES
  ('LASER', 'Laser Power & Infra Limited', 'Laser Power,Laser Power & Infra', 'GSTIN and pricing basis for Laser orders pending (management).'),
  ('GMD', 'G.M. Dalui', 'GM Dalui,G M Dalui,GMD', 'Pricing basis for GMD job work pending; keyways sold or free – pending.'),
  ('UIC', 'UIC', 'UIC', 'GSTIN / pricing basis pending.'),
  ('DAILMER', 'Dailmer', 'Dailmer', 'GSTIN / pricing basis pending.')
ON CONFLICT ("code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "acc_group_recons" (
  "id"              SERIAL PRIMARY KEY,
  "company_id"      INTEGER NOT NULL,
  "month"           DATE NOT NULL,
  "app_balance"     DECIMAL(16,2),
  "tally_balance"   DECIMAL(16,2),
  "their_balance"   DECIMAL(16,2),
  "status"          TEXT NOT NULL DEFAULT 'OPEN',
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "updated_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_group_recons_key" ON "acc_group_recons" ("company_id", "month");

CREATE TABLE IF NOT EXISTS "acc_group_price_checks" (
  "id"              SERIAL PRIMARY KEY,
  "company_id"      INTEGER NOT NULL,
  "ref"             TEXT,
  "item"            TEXT,
  "rate"            DECIMAL(14,4) NOT NULL,
  "cost_per_unit"   DECIMAL(14,4),
  "basis_rate"      DECIMAL(14,4),
  "va_pct"          DECIMAL(8,2),
  "result"          TEXT NOT NULL,
  "remarks"         TEXT,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- ---- Lanarsy LC / BOE pending issue (spec line 41, logged 01-12-2026): LC ref, bank and amount are placeholders
-- until Chandan confirms; BOE status and fund date not yet given; Arghya Sinha (GMD) follows up, due 02-12 14:00 IST.
INSERT INTO "acc_bank_instruments" ("kind", "order_id", "ref_no", "bank", "counterparty", "amount", "status", "placeholder", "follow_up_owner", "follow_up_due", "follow_up_note", "remarks", "created_by_name")
SELECT 'LC_RECEIVED', o."id", 'LANARSY-LC (placeholder)', NULL, 'Lanarsy', 7185036, 'EXTENSION_PENDING', true, 'Arghya Sinha (GMD)', TIMESTAMPTZ '2026-12-02 14:00:00+05:30',
       'Written confirmation of LC extension, BOE submission / acceptance and fund date.',
       'POD received 28-11-2026; LC extension awaited from Mr. Ramakrishna Kintada (Lanarsy); Chandan to confirm LC ref / bank / amount. Outstanding Rs 71,85,036.', 'migration 20261203050000'
FROM "orders" o
WHERE o."po_number" LIKE '%2025-26/073%'
  AND NOT EXISTS (SELECT 1 FROM "acc_bank_instruments" WHERE "ref_no" = 'LANARSY-LC (placeholder)')
LIMIT 1;

INSERT INTO "acc_bank_instruments" ("kind", "order_id", "parent_id", "ref_no", "counterparty", "amount", "status", "boe_status", "placeholder", "follow_up_owner", "follow_up_due", "remarks", "created_by_name")
SELECT 'BOE', lc."order_id", lc."id", 'LANARSY-BOE (pending)', 'Lanarsy', 7185036, 'PENDING', 'NOT_SUBMITTED', true, 'Arghya Sinha (GMD)', TIMESTAMPTZ '2026-12-02 14:00:00+05:30',
       'BOE status and fund date not yet given.', 'migration 20261203050000'
FROM "acc_bank_instruments" lc
WHERE lc."ref_no" = 'LANARSY-LC (placeholder)'
  AND NOT EXISTS (SELECT 1 FROM "acc_bank_instruments" WHERE "ref_no" = 'LANARSY-BOE (pending)')
LIMIT 1;
