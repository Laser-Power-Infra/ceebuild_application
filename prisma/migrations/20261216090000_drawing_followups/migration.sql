-- Drawing follow-up mails to the client (Puja 10-12-2026). Additive and idempotent.
-- drawing_followups: one OPEN row per order + kind –
--   NOT_AVAILABLE = the approved drawings needed to start production are not received;
--   TO_CONFIRM    = client files attached "to confirm" (drawing no. / revision / applicability not clear).
-- The app never mails: n8n picks up QUEUED rows due today (GET / POST /api/n8n/drawing-followups), sends them from
-- Puja's Laser mailbox and confirms "sent". Reminders every day at exec_settings DRAWING_FOLLOWUP_SEND_TIME (10:00 IST),
-- at most once a day (drawing_followup_sends unique per row + day), until the drawings are in the library / confirmed
-- (CLOSED by the daily job) or an Admin holds the row with a reason. DRAWING_FOLLOWUP_AUTO_SEND off (default) = DRAFT,
-- "would send" logged, Send / Hold on the screen.

CREATE TABLE IF NOT EXISTS drawing_followups (
  id                 SERIAL PRIMARY KEY,
  order_id           INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  -- NOT_AVAILABLE | TO_CONFIRM
  kind               TEXT NOT NULL,
  -- [{ drawingNo, item, marks: [] }]
  items              JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- [{ fileId, fileName, sizeBytes, marks: [] }]
  files              JSONB NOT NULL DEFAULT '[]'::jsonb,
  to_emails          TEXT,
  cc_emails          TEXT,
  recipients_source  TEXT,
  -- Recipients typed on the screen: the daily job keeps them.
  recipients_edited  BOOLEAN NOT NULL DEFAULT FALSE,
  subject            TEXT,
  body               TEXT,
  -- DRAFT | QUEUED | SENT | FAILED | HELD | CLOSED
  status             TEXT NOT NULL DEFAULT 'DRAFT',
  pending_since      DATE NOT NULL DEFAULT CURRENT_DATE,
  send_count         INT NOT NULL DEFAULT 0,
  last_sent_on       DATE,
  sent_at            TIMESTAMPTZ,
  next_due           TIMESTAMPTZ,
  queued_on          DATE,
  queued_at          TIMESTAMPTZ,
  queued_by_name     TEXT,
  would_send_on      DATE,
  message_id         TEXT,
  thread_id          TEXT,
  error              TEXT,
  hold_reason        TEXT,
  held_by_name       TEXT,
  held_at            TIMESTAMPTZ,
  closed_reason      TEXT,
  closed_at          TIMESTAMPTZ,
  template_version   TEXT,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS drawing_followups_open_uq ON drawing_followups (order_id, kind) WHERE status <> 'CLOSED';
CREATE INDEX IF NOT EXISTS drawing_followups_status_idx ON drawing_followups (status);

-- One send per row and IST day (n8n "sent" confirmations are idempotent on it).
CREATE TABLE IF NOT EXISTS drawing_followup_sends (
  id            SERIAL PRIMARY KEY,
  followup_id   INT NOT NULL REFERENCES drawing_followups(id) ON DELETE CASCADE,
  sent_on       DATE NOT NULL,
  reminder_no   INT NOT NULL DEFAULT 1,
  to_emails     TEXT,
  subject       TEXT,
  message_id    TEXT,
  thread_id     TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (followup_id, sent_on)
);

-- Settings (exec_settings key / value): the safety switch OFF and the daily send time.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('DRAWING_FOLLOWUP_AUTO_SEND', 'false', 'Drawing follow-ups to clients: queue the mails for n8n by themselves (true only after Puja approves the mail text; false = DRAFT, "would send", Send on the screen)', 'Drawings', FALSE),
  ('DRAWING_FOLLOWUP_SEND_TIME', '10:00', 'Drawing follow-ups: daily send time (IST, HH:MM) – every day until the drawings are received / confirmed', 'Drawings', FALSE)
ON CONFLICT (key) DO NOTHING;

-- Daily job: builds / refreshes / closes the rows from the library gaps, due at the send time.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('drawing-followups', 'Drawing follow-ups to clients (daily 09:30, due 10:00)', 'SCHEDULED', '30 9 * * *', TRUE,
   'Live orders whose marks have no approved drawing (or client files attached "to confirm"): one NOT_AVAILABLE / TO_CONFIRM row per order, refreshed daily and due at DRAWING_FOLLOWUP_SEND_TIME (10:00 IST); closed the day the drawings are in the library / confirmed. Queued for n8n only when DRAWING_FOLLOWUP_AUTO_SEND is on and the mail text is approved; else DRAFT ("would send"). Logged in edit_logs.',
   'App only', 235)
ON CONFLICT (job_key) DO NOTHING;
