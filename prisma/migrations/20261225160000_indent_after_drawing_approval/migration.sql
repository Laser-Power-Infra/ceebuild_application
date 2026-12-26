-- Puja 25-12-2026: the RM indent is issued only after the client's drawing approval; reminders go to every party
-- wherever an approval is pending (the LCC reminder hold is removed – one generic rule).
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('INDENT_AFTER_DRAWING_APPROVAL', 'true', 'RM indent issued only after the client''s drawing approval (Puja 25-12-2026; draft allowed before, Admin override with remark)', 'Drawings', false)
ON CONFLICT (key) DO NOTHING;
UPDATE exec_settings SET value = '', updated_by_name = 'Puja Agarwal 25-12-2026 (one reminder rule for all parties)', updated_at = now()
WHERE key = 'CLIENT_REMIND_SKIP' AND value <> '';
-- Puja 25-12-2026: no "use a stock / offcut bar only at >= 60 % yield" – an offcut is valued at scrap, so one that fits
-- is always used first (0 = any yield).
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS stock_min_yield_pct NUMERIC(5,2) DEFAULT 0;
UPDATE plan_settings SET stock_min_yield_pct = 0 WHERE stock_min_yield_pct IS DISTINCT FROM 0;
