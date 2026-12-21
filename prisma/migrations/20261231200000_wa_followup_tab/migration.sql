-- WhatsApp Follow-up tab (Puja 21-12-2026): ONE query / message / suggestion = ONE number (C-0001, C = Ceebuild app) and ONE
-- WhatsApp message to Puja. A registry of follow-up types holds Puja's instruction per type. Additive, IF NOT EXISTS only.
-- Never applied by the branch author: apply from Admin > Maintenance after a DB backup.

-- Running number, never reused (a sequence is not rolled back, so a failed send or a cancelled transaction never repeats one).
CREATE SEQUENCE IF NOT EXISTS wa_followup_no_seq START 1;

CREATE TABLE IF NOT EXISTS wa_followup_types (
  type_key          TEXT PRIMARY KEY,
  label             TEXT NOT NULL,
  instruction       TEXT NOT NULL DEFAULT '',         -- Puja's instruction for this type (what to do with her reply)
  instruction_by    TEXT,                             -- who last set it (NULL = draft written by the build, not yet confirmed)
  resend_mode       TEXT NOT NULL DEFAULT 'DAILY',    -- DAILY | DAILY_WORKING (Mon-Sat, no holidays) | EVERY_N_DAYS | NEVER
  resend_every_days INT  NOT NULL DEFAULT 1,
  forward_to        TEXT,                             -- who the reply is forwarded to (free text: name / number), may be empty
  source_task       TEXT,                             -- the Claude scheduled task this type came from
  active            BOOLEAN NOT NULL DEFAULT TRUE,
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS wa_followups (
  id            SERIAL PRIMARY KEY,
  no            INT  NOT NULL UNIQUE DEFAULT nextval('wa_followup_no_seq'),
  type_key      TEXT NOT NULL,
  subject       TEXT NOT NULL,
  body          TEXT NOT NULL DEFAULT '',
  to_number     TEXT NOT NULL,                        -- digits, Puja's number (918820044755)
  status        TEXT NOT NULL DEFAULT 'WAITING',      -- WAITING | REPLIED | SUPERSEDED
  send_state    TEXT NOT NULL DEFAULT 'QUEUED',       -- QUEUED | SENT | FAILED
  send_error    TEXT,
  sent_at       TIMESTAMPTZ,
  provider_id   TEXT,                                 -- WhatsApp message id (a reply quoting it is matched to this record)
  reply_text    TEXT,
  replied_at    TIMESTAMPTZ,
  reply_message_id TEXT,
  resend_of     INT,                                  -- id of the record this one replaced (a fresh number each time)
  superseded_by INT,                                  -- id of the record that replaced this one
  resend_count  INT  NOT NULL DEFAULT 0,
  ref_key       TEXT,                                 -- what the record is about (one open record per type + ref_key)
  origin_task   TEXT,                                 -- originating scheduled task / generator
  created_by    TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_followups_status_idx ON wa_followups (status, send_state);
CREATE INDEX IF NOT EXISTS wa_followups_ref_idx ON wa_followups (type_key, ref_key);
CREATE INDEX IF NOT EXISTS wa_followups_provider_idx ON wa_followups (provider_id);

-- Event trail of every record (created, sent, failed, reminder, replied, superseded, manual changes).
CREATE TABLE IF NOT EXISTS wa_followup_events (
  id          SERIAL PRIMARY KEY,
  followup_id INT NOT NULL,
  event       TEXT NOT NULL,
  detail      TEXT,
  by_name     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_followup_events_idx ON wa_followup_events (followup_id, id);

-- Starting registry. The instruction texts are DRAFTS from the build (instruction_by stays NULL until Puja confirms or edits
-- them in the tab); resend rules are what Puja said on 21-12-2026: anything still waiting goes again with a new number.
INSERT INTO wa_followup_types (type_key, label, instruction, resend_mode, resend_every_days, forward_to, source_task) VALUES
  ('CLIENT_DOC_PENDING', 'Client approval / confirmation pending (QAP, drawings, delivery extension)',
   'DRAFT: one message per pending document or confirmation, Mon-Sat. Her reply is saved on the record. A reply such as "remind" means the client reminder mail goes out (sent by Claude until the app mail sender is approved); "approved" / "received" closes the item; "hold" stops it. Still waiting next working day = new number.',
   'DAILY_WORKING', 1, NULL, 'LCC QAP & extension follow-up'),
  ('EXPORT_FAILED', 'Data refresh failed (Power BI export, sheet append)',
   'DRAFT: raised only when the same refresh failed two runs in a row. Reply with what to do (retry / ignore / call IT). Re-sent daily with a new number until answered.',
   'DAILY', 1, NULL, 'CEEBUILD EXECUTION TRACKING - Power BI append'),
  ('APPROVAL_FOR_PUJA', 'Approval or decision waiting for Puja (proposed, not generated yet)',
   'DRAFT: one message per approval waiting for Puja. Reply approved / rejected + reason; the app applies it only after Puja confirms this type.',
   'DAILY_WORKING', 1, NULL, NULL),
  ('GENERAL_QUERY', 'General query / suggestion (typed in the tab)',
   'DRAFT: reply is saved on the record. Not re-sent unless Puja changes this type.',
   'NEVER', 1, NULL, NULL)
ON CONFLICT (type_key) DO NOTHING;

-- Scheduler job: OFF for sending (auto_send = FALSE) = dry run only, the preview is logged in the job result.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send, whatsapp_to) VALUES
  ('wa-followup', 'WhatsApp Follow-up – numbered messages to Puja (C-0001 ...)', 'SCHEDULED', '47 10 * * *', TRUE,
   'Raises the Ceebuild follow-ups from the app''s own data (LCC PO 42008150 approvals not yet received), re-sends every record still waiting for Puja''s reply as a fresh message with a NEW number by its type''s instruction (WhatsApp Follow-up tab > Types), retries sends that failed. One record = one number = one message. With auto-send OFF it only previews.',
   'WhatsApp (Evolution, AI Team number)', 244, FALSE, NULL)
ON CONFLICT (job_key) DO NOTHING;
