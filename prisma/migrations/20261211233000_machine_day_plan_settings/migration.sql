-- Machine plan – next 5 days (Puja 06-12-2026): days assessed and the working-day lag between two stages of a mark.
-- Settings only (the assessment is not saved). Additive and idempotent.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('MACHINE_PLAN_DAYS', '5', 'Machine plan: working days assessed (day 1 = tomorrow)', 'Production plan', FALSE),
  ('PLAN_STAGE_LAG_DAYS', '1', 'Machine plan: working days a stage waits for the pieces of the previous stage (0 = same day)', 'Production plan', FALSE)
ON CONFLICT (key) DO NOTHING;
