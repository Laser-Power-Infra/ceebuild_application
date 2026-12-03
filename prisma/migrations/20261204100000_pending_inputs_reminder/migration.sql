-- Pending inputs – consolidated reminders per owner (r4, 03-12-2026). Additive only. Apply by hand after a pg_dump backup.

-- One row per recipient per day (the unique key is the dedupe: nobody is reminded twice the same day).
CREATE TABLE IF NOT EXISTS pending_input_reminder_sends (
  id SERIAL PRIMARY KEY,
  send_date DATE NOT NULL,                         -- IST date
  recipient_key TEXT NOT NULL,                     -- person:<id> | user:<id> | owner:<name> | manager
  recipient_name TEXT NOT NULL,
  owner_names TEXT[] NOT NULL DEFAULT '{}',        -- owner texts on the lines covered
  is_manager BOOLEAN NOT NULL DEFAULT FALSE,       -- escalation message
  to_phone TEXT NULL,
  to_email TEXT NULL,
  line_ids INT[] NOT NULL DEFAULT '{}',
  line_count INT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'SENDING',          -- SENDING | SENT | PARTLY_SENT | FAILED
  detail TEXT NULL,
  trigger_kind TEXT NOT NULL DEFAULT 'SCHEDULE',   -- SCHEDULE | MANUAL
  by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS pending_input_reminder_sends_day_key ON pending_input_reminder_sends (send_date, recipient_key);
CREATE INDEX IF NOT EXISTS pending_input_reminder_sends_created_idx ON pending_input_reminder_sends (created_at);

-- Settings (Admin › Settings). Enabled OFF by default; manager number blank = no escalation.
INSERT INTO admin_settings (key, value, label) VALUES
  ('PENDING_REMIND_ENABLED', 'false', 'Pending inputs: send the daily reminders per owner (true / false)'),
  ('PENDING_REMIND_SEND_TIME', '10:00', 'Pending inputs: reminder send time (HH:MM, IST)'),
  ('PENDING_REMIND_MIN_AGE_DAYS', '3', 'Pending inputs: remind only lines open at least N days'),
  ('PENDING_REMIND_REPEAT_DAYS', '2', 'Pending inputs: repeat a reminder every N days'),
  ('PENDING_REMIND_ESCALATE_DAYS', '7', 'Pending inputs: escalate lines open N+ days to the manager'),
  ('PENDING_REMIND_MANAGER_WHATSAPP', '', 'Pending inputs: manager WhatsApp number for escalations (blank = none)'),
  ('PENDING_REMIND_MANAGER_EMAIL', '', 'Pending inputs: manager mail for escalations (blank = none)'),
  ('PENDING_REMIND_CHANNELS', 'WHATSAPP,MAIL', 'Pending inputs: reminder channels (WHATSAPP, MAIL)')
ON CONFLICT (key) DO NOTHING;

-- Scheduler job: runs every 30 min, sends at the first run at / after PENDING_REMIND_SEND_TIME (once a day per person).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, mail_to) VALUES
  ('pending-inputs-reminder', 'Pending inputs reminder (per owner)', 'SCHEDULED', '*/30 * * * *', TRUE,
   'One WhatsApp / mail per owner listing their open pending inputs (age + link); escalation to the manager after N days. Settings PENDING_REMIND_* (Admin > Settings).',
   'App (PENDING_REMIND_ENABLED, default OFF); summary to Puja when auto-send is ON', 151, 'puja.agarwal@laserpowerinfra.com')
ON CONFLICT (job_key) DO NOTHING;

-- The older per-line job is replaced by the consolidated one (its /api/n8n route keeps working).
UPDATE scheduled_jobs SET enabled = FALSE, description = 'Replaced by pending-inputs-reminder (r4).' WHERE job_key = 'pending-input-reminders';
