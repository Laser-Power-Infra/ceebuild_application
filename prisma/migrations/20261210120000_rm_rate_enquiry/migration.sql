-- Steel rate enquiry + supplier replies (Puja 06-12-2026, "Steel rate logic" parts 4-5). Additive, idempotent.
-- rm_rate_enquiries: one row per daily run covering every stale family (CHANNEL / ANGLE / FLAT / ROD).
-- rm_rate_enquiry_mails: one mail per supplier; sent by n8n on the Laser mailbox (GET / POST /api/n8n/rm-enquiries).
-- rm_rate_quotes: every quoted size / family from a reply (POST /api/n8n/rm-quote) or typed by Purchase, with the check
-- result: AUTO (new RM_RATE QUOTE row) / AUTO_NOT_LOWER / PENDING (Puja Approve / Reject) / APPROVED / REJECTED.

CREATE TABLE IF NOT EXISTS rm_rate_enquiries (
  id               SERIAL PRIMARY KEY,
  families         TEXT[] NOT NULL,
  sizes            JSONB NOT NULL DEFAULT '{}'::jsonb,
  qty_mt           NUMERIC(10,2) NOT NULL,
  suppliers        TEXT[] NOT NULL DEFAULT '{}',
  -- DRAFT | QUEUED | SENT | CLOSED | CANCELLED
  status           TEXT NOT NULL DEFAULT 'DRAFT',
  template_version TEXT,
  note             TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by_name  TEXT,
  sent_at          TIMESTAMPTZ,
  closed_at        TIMESTAMPTZ,
  closed_reason    TEXT
);
CREATE INDEX IF NOT EXISTS rm_rate_enquiries_status_idx ON rm_rate_enquiries (status);

CREATE TABLE IF NOT EXISTS rm_rate_enquiry_mails (
  id              SERIAL PRIMARY KEY,
  enquiry_id      INT NOT NULL REFERENCES rm_rate_enquiries(id),
  supplier        TEXT NOT NULL,
  to_email        TEXT,
  subject         TEXT NOT NULL,
  body            TEXT NOT NULL,
  -- DRAFT | QUEUED | SENT | NO_EMAIL | FAILED | CANCELLED
  status          TEXT NOT NULL DEFAULT 'DRAFT',
  queued_at       TIMESTAMPTZ,
  queued_by_name  TEXT,
  sent_at         TIMESTAMPTZ,
  message_id      TEXT,
  thread_id       TEXT,
  error           TEXT,
  replied_at      TIMESTAMPTZ,
  resend_count    INT NOT NULL DEFAULT 0,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rm_rate_enquiry_mails_enq_idx ON rm_rate_enquiry_mails (enquiry_id);
CREATE INDEX IF NOT EXISTS rm_rate_enquiry_mails_status_idx ON rm_rate_enquiry_mails (status);

CREATE TABLE IF NOT EXISTS rm_rate_quotes (
  id              SERIAL PRIMARY KEY,
  enquiry_id      INT REFERENCES rm_rate_enquiries(id),
  mail_id         INT REFERENCES rm_rate_enquiry_mails(id),
  supplier        TEXT NOT NULL,
  from_email      TEXT,
  -- MAIL | WHATSAPP | MANUAL
  via             TEXT NOT NULL DEFAULT 'MAIL',
  message_id      TEXT,
  received_on     DATE NOT NULL,
  -- section key on the RM purchase list, else the family
  subject_key     TEXT NOT NULL,
  subject_label   TEXT,
  rate_in         NUMERIC(12,2),
  rate_net        NUMERIC(12,2),
  gst             TEXT,
  basis           TEXT,
  tc              BOOLEAN,
  validity_days   INT,
  min_qty_mt      NUMERIC(10,2),
  last_firm       NUMERIC(12,2),
  move_pct        NUMERIC(8,2),
  notes           TEXT[] NOT NULL DEFAULT '{}',
  fails           TEXT[] NOT NULL DEFAULT '{}',
  -- AUTO | AUTO_NOT_LOWER | PENDING | APPROVED | REJECTED
  status          TEXT NOT NULL,
  cost_rate_id    INT,
  raw             JSONB,
  decided_by_name TEXT,
  decided_at      TIMESTAMPTZ,
  decision_remark TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by_name TEXT
);
CREATE INDEX IF NOT EXISTS rm_rate_quotes_status_idx ON rm_rate_quotes (status);
CREATE INDEX IF NOT EXISTS rm_rate_quotes_enq_idx ON rm_rate_quotes (enquiry_id);
-- The same reply line posted twice is stored once (n8n retries).
CREATE UNIQUE INDEX IF NOT EXISTS rm_rate_quotes_dedupe ON rm_rate_quotes (supplier, subject_key, received_on, rate_in, COALESCE(message_id, ''));

INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('rm-rate-enquiry', 'Steel rate enquiry (daily 09:00)', 'SCHEDULED', '0 9 * * *', TRUE,
   'Steel families (CHANNEL / ANGLE / FLAT / ROD) whose firm rate is older than RM_FIRM_MAX_DAYS and have no open enquiry: one enquiry (RM_ENQUIRY_MIN_MT) to the regular suppliers, one mail per supplier with [CB-RATE-id]. Queued for n8n (Laser mailbox) only when RM_ENQUIRY_AUTOSEND is on and the template is approved, else DRAFT with Send on Purchase home. Closes enquiries whose families are firm again.',
   'n8n (Laser mailbox)', 234)
ON CONFLICT (job_key) DO NOTHING;
