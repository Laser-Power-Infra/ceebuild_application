-- Puja 06-12-2026: (1) T19 Tally payment vouchers (bank + cash) for the bank statement / cash / party-ledger checks –
-- no bank ledger or account no. is stored; (2) "Fixed in Tally" tick with a remark on Accounts gaps; (3) ageing /
-- escalation days as Accounts settings; (4) the monthly gap mail as scheduler job accounts-gaps-monthly (auto-send OFF). NEW TABLES + SETTINGS ONLY. Take a DB backup first.
CREATE TABLE IF NOT EXISTS tl_payments (
  id           BIGSERIAL PRIMARY KEY,
  guid         TEXT NOT NULL,
  line_no      INT NOT NULL DEFAULT 0,
  alter_id     BIGINT,
  voucher_no   TEXT,
  voucher_date DATE NOT NULL,
  voucher_type TEXT,
  party_name   TEXT,
  bill_ref     TEXT,
  order_ref    TEXT,
  amount       NUMERIC(16,2),
  tds_amount   NUMERIC(16,2),
  mode         TEXT,
  narration    TEXT,
  raw          JSONB NOT NULL DEFAULT '{}',
  load_run_id  INT,
  loaded_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS tl_payments_key ON tl_payments(guid, line_no);
CREATE INDEX IF NOT EXISTS tl_payments_date_idx ON tl_payments(voucher_date);
CREATE INDEX IF NOT EXISTS tl_payments_party_idx ON tl_payments(party_name);

CREATE TABLE IF NOT EXISTS acc_gap_marks (
  id              SERIAL PRIMARY KEY,
  check_key       VARCHAR(40) NOT NULL,
  gap_key         VARCHAR(200) NOT NULL,
  status          VARCHAR(20) NOT NULL DEFAULT 'FIXED',
  remark          TEXT NOT NULL,
  gap_text        TEXT,
  gap_date        DATE,
  amount          NUMERIC(16,2),
  marked_by_name  TEXT,
  marked_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  cleared_at      TIMESTAMPTZ,
  cleared_by_name TEXT
);
CREATE UNIQUE INDEX IF NOT EXISTS acc_gap_marks_key ON acc_gap_marks(check_key, gap_key);

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('GAP_WARN_DAYS', 'Accounts gap – ageing (amber) after', 7, NULL, 'days', false, 'A gap older than this is amber on Accounts.'),
  ('GAP_ESCALATE_DAYS', 'Accounts gap – escalate to Management after', 30, NULL, 'days', false, 'A gap older than this is red "Escalated" and listed in the monthly gap mail.')
ON CONFLICT ("key") DO NOTHING;

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('accounts-gaps-monthly', 'Accounts gap summary (monthly, 5th)', 'SCHEDULED', '30 9 5 * *', TRUE, 'Open / escalated / marked-fixed Accounts gaps with ageing (read only).', 'App mails Admin + Management users when auto-send is ON (default OFF)', 225)
ON CONFLICT (job_key) DO NOTHING;
UPDATE scheduled_jobs SET mail_to = 'ADMINS' WHERE job_key = 'accounts-gaps-monthly' AND mail_to IS NULL;
