-- Inspection call reminders at 3 and 7 days (Puja 28-11-2026)
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS reminders_sent INT NOT NULL DEFAULT 0;
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS last_reminder_at TIMESTAMPTZ
