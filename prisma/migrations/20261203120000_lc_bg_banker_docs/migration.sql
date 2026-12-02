-- ACC-02 LC / BG documentation for the banker (Puja 02-12-2026). Additive only.
-- Extends the banking register (acc_bank_instruments: the LC_RECEIVED / BOE / BG rows) and order_securities
-- (issued BGs). No bank account numbers anywhere. Defaults seeded with ON CONFLICT DO NOTHING.

CREATE TABLE IF NOT EXISTS "acc_banker_contacts" (
  "id"              SERIAL PRIMARY KEY,
  "bank"            TEXT NOT NULL,
  "branch"          TEXT,
  "rm_name"         TEXT,
  "email"           TEXT,
  "phone"           TEXT,
  "remarks"         TEXT,
  "active"          BOOLEAN NOT NULL DEFAULT TRUE,
  "created_by_name" TEXT,
  "created_at"      TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"      TIMESTAMPTZ(6)
);

CREATE TABLE IF NOT EXISTS "acc_lcs" (
  "id"                 SERIAL PRIMARY KEY,
  "instrument_id"      INT,
  "order_id"           INT,
  "lc_no"              TEXT,
  "issuing_bank"       TEXT,
  "advising_bank"      TEXT,
  "banker_contact_id"  INT,
  "amount"             DECIMAL(16,2),
  "tolerance_pct"      DECIMAL(8,3),
  "issue_date"         DATE,
  "expiry_date"        DATE,
  "last_shipment_date" DATE,
  "presentation_days"  INT,
  "usance_days"        INT,
  "partial_shipment"   BOOLEAN,
  "beneficiary_text"   TEXT,
  "applicant_text"     TEXT,
  "documents_required" JSONB NOT NULL DEFAULT '[]',
  "special_clauses"    TEXT,
  "file_key"           TEXT,
  "file_name"          TEXT,
  "file_hash"          TEXT,
  "ai_status"          TEXT NOT NULL DEFAULT 'MANUAL',
  "ai_read"            JSONB,
  "ai_note"            TEXT,
  "confirmed_by_name"  TEXT,
  "confirmed_at"       TIMESTAMPTZ(6),
  "status"             TEXT NOT NULL DEFAULT 'ACTIVE',
  "remarks"            TEXT,
  "created_by_name"    TEXT,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"         TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_lcs_order_idx" ON "acc_lcs" ("order_id");
CREATE INDEX IF NOT EXISTS "acc_lcs_instrument_idx" ON "acc_lcs" ("instrument_id");

CREATE TABLE IF NOT EXISTS "acc_lc_bills" (
  "id"                    SERIAL PRIMARY KEY,
  "lc_id"                 INT NOT NULL,
  "order_id"              INT,
  "dispatch_id"           INT,
  "invoice_id"            INT,
  "bill_no"               TEXT NOT NULL,
  "amount"                DECIMAL(16,2) NOT NULL DEFAULT 0,
  "state"                 TEXT NOT NULL DEFAULT 'DRAFT',
  "actual_weight_billing" BOOLEAN NOT NULL DEFAULT FALSE,
  "pod_required"          BOOLEAN NOT NULL DEFAULT FALSE,
  "shipment_date"         DATE,
  "presentation_deadline" DATE,
  "checklist"             JSONB NOT NULL DEFAULT '[]',
  "doc_ticks"             JSONB NOT NULL DEFAULT '{}',
  "doc_uploads"           JSONB NOT NULL DEFAULT '{}',
  "rule_check"            JSONB,
  "ai_check"              JSONB,
  "ai_hash"               TEXT,
  "checked_at"            TIMESTAMPTZ(6),
  "pack_file_key"         TEXT,
  "approval_queue_id"     INT,
  "submitted_date"        DATE,
  "scrutiny_date"         DATE,
  "discrepancy_date"      DATE,
  "discrepancy_note"      TEXT,
  "accepted_date"         DATE,
  "due_date"              DATE,
  "realised_date"         DATE,
  "realised_amount"       DECIMAL(16,2),
  "discounted_date"       DATE,
  "discount_charges"      DECIMAL(16,2),
  "boe_instrument_id"     INT,
  "collection_id"         INT,
  "remarks"               TEXT,
  "created_by_name"       TEXT,
  "created_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"            TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"            TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_lc_bills_lc_idx" ON "acc_lc_bills" ("lc_id");
CREATE INDEX IF NOT EXISTS "acc_lc_bills_state_idx" ON "acc_lc_bills" ("state");

CREATE TABLE IF NOT EXISTS "acc_bg_requests" (
  "id"                  SERIAL PRIMARY KEY,
  "bg_type"             TEXT NOT NULL,
  "order_id"            INT,
  "amount"              DECIMAL(16,2) NOT NULL DEFAULT 0,
  "validity_date"       DATE,
  "claim_period_days"   INT,
  "beneficiary"         TEXT,
  "purpose"             TEXT,
  "format_doc_id"       INT,
  "format_file_key"     TEXT,
  "format_file_name"    TEXT,
  "po_doc_id"           INT,
  "margin_pct"          DECIMAL(8,3),
  "margin_amount"       DECIMAL(16,2),
  "limit_note"          TEXT,
  "authority_needed"    BOOLEAN NOT NULL DEFAULT FALSE,
  "banker_contact_id"   INT,
  "state"               TEXT NOT NULL DEFAULT 'DRAFT',
  "approval_queue_id"   INT,
  "pack_file_key"       TEXT,
  "bg_no"               TEXT,
  "issue_date"          DATE,
  "expiry_date"         DATE,
  "claim_expiry_date"   DATE,
  "release_date"        DATE,
  "bg_copy_key"         TEXT,
  "sent_to_client_date" DATE,
  "release_letter_key"  TEXT,
  "returned_to_bank_date" DATE,
  "cancelled_date"      DATE,
  "instrument_id"       INT,
  "order_security_id"   INT,
  "alerts_sent"         JSONB NOT NULL DEFAULT '[]',
  "remarks"             TEXT,
  "created_by_name"     TEXT,
  "created_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "deleted_at"          TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS "acc_bg_requests_state_idx" ON "acc_bg_requests" ("state");

-- LC amendment / extension (dispatch gate) and BG extension / amendment.
CREATE TABLE IF NOT EXISTS "acc_instrument_amendments" (
  "id"                 SERIAL PRIMARY KEY,
  "subject_type"       TEXT NOT NULL,
  "subject_id"         INT NOT NULL,
  "kind"               TEXT NOT NULL,
  "reason"             TEXT,
  "new_expiry_date"    DATE,
  "new_last_shipment"  DATE,
  "new_amount"         DECIMAL(16,2),
  "state"              TEXT NOT NULL DEFAULT 'REQUESTED',
  "letter_key"         TEXT,
  "amended_copy_key"   TEXT,
  "received_date"      DATE,
  "remarks"            TEXT,
  "created_by_name"    TEXT,
  "created_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  "updated_at"         TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "acc_instrument_amendments_subject_idx" ON "acc_instrument_amendments" ("subject_type", "subject_id");

-- Every mail / hand delivery to the bank, with the acknowledgement; escalation after N working days.
CREATE TABLE IF NOT EXISTS "acc_bank_submissions" (
  "id"                SERIAL PRIMARY KEY,
  "subject_type"      TEXT NOT NULL,
  "subject_id"        INT NOT NULL,
  "banker_contact_id" INT,
  "channel"           TEXT NOT NULL DEFAULT 'EMAIL',
  "mail_to"           TEXT,
  "mail_subject"      TEXT,
  "mail_body"         TEXT,
  "mail_status"       TEXT NOT NULL DEFAULT 'DRAFT',
  "submitted_on"      DATE NOT NULL,
  "ack_key"           TEXT,
  "ack_on"            DATE,
  "responded_on"      DATE,
  "response_note"     TEXT,
  "escalated_on"      DATE,
  "pending_docs"      JSONB NOT NULL DEFAULT '[]',
  "created_by_name"   TEXT,
  "created_at"        TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS "acc_bank_submissions_subject_idx" ON "acc_bank_submissions" ("subject_type", "subject_id");

CREATE TABLE IF NOT EXISTS "acc_ai_cache" (
  "id"         SERIAL PRIMARY KEY,
  "purpose"    TEXT NOT NULL,
  "file_hash"  TEXT NOT NULL,
  "model"      TEXT,
  "result"     JSONB NOT NULL,
  "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS "acc_ai_cache_key" ON "acc_ai_cache" ("purpose", "file_hash");

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('LC_PRESENTATION_DAYS_DEFAULT', 'LC – presentation period when the LC does not say', 21, NULL, 'days', false, 'UCP 600 default 21 days after shipment.'),
  ('LC_PRESENTATION_WARN_DAYS', 'LC bill – warn before the presentation deadline', 5, NULL, 'days', false, NULL),
  ('LC_BOE_ACCEPT_DAYS', 'LC bill – BOE acceptance expected within', 7, NULL, 'days', false, 'After submission to the bank.'),
  ('LC_MATURITY_WARN_DAYS', 'LC bill – maturity alert before the due date', 7, NULL, 'days', false, NULL),
  ('BG_ALERT_DAYS', 'BG register – alerts before expiry', NULL, '60,30,15', 'days', false, 'Puja 02-12-2026.'),
  ('BANK_RESPONSE_ESCALATE_WD', 'No bank response – escalate to Puja after', 2, NULL, 'working days', false, 'Sundays off.'),
  ('LCBG_MAIL_AUTO_SEND', 'LC / BG mails to the banker – auto send (1 = on)', 0, NULL, 'flag', false, 'OFF: the app makes a mail draft only.'),
  ('LCBG_ESCALATE_TO', 'LC / BG escalation to', NULL, 'Puja Agarwal', NULL, false, NULL)
ON CONFLICT ("key") DO NOTHING;

INSERT INTO approval_matrix (seed_key, approval_type, label, value_limit, approver_name, backup_name, escalation_hours, pending_input, active, sort) VALUES
  ('LC_BILL_PACK', 'LC_BILL_PACK', 'LC bill pack before submission to the banker', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 200),
  ('BG_REQUEST', 'BG_REQUEST', 'BG request / banker pack', NULL, 'Puja Agarwal', 'Deepakji', 24, 'Backup proposed as Deepakji – confirm', TRUE, 210)
ON CONFLICT (seed_key) DO NOTHING;
