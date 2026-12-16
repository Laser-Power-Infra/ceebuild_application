-- Rule 260 (Puja 16-12-2026): merged cutting plan over all indents without a purchase order, weekly and on a button.
CREATE TABLE IF NOT EXISTS rm_merged_plans (
  id SERIAL PRIMARY KEY,
  plan_no TEXT NOT NULL UNIQUE,
  trigger_kind TEXT NOT NULL,              -- WEEKLY | BUTTON
  status TEXT NOT NULL DEFAULT 'CURRENT',  -- CURRENT | SUPERSEDED
  indent_ids INT[] NOT NULL DEFAULT '{}',
  before_kg NUMERIC(14,1) NOT NULL DEFAULT 0,
  after_kg NUMERIC(14,1) NOT NULL DEFAULT 0,
  before_bars INT NOT NULL DEFAULT 0,
  after_bars INT NOT NULL DEFAULT 0,
  plan JSONB NOT NULL,
  created_by_name TEXT,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rm_merged_plans_status_idx ON rm_merged_plans (status, id);
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('merged-indent-plan', 'Merged indent plan (weekly)', 'SCHEDULED', '0 7 * * 1', TRUE, 'All indents without a purchase order clubbed: lengths of every order reshuffled into one cutting plan.', 'App (Purchase > Indents > Merged plan)', 45)
ON CONFLICT (job_key) DO NOTHING;
