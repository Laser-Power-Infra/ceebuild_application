-- Rule 260 (Puja 16-12-2026 "yes"): clubbed indent made from the merged plan once approved; before = the replaced lines (Undo).
CREATE TABLE IF NOT EXISTS rm_clubbed_indents (
  id SERIAL PRIMARY KEY,
  club_no TEXT NOT NULL UNIQUE,
  merged_plan_id INT NOT NULL,
  status TEXT NOT NULL DEFAULT 'APPROVED',  -- APPROVED | UNDONE
  sections JSONB NOT NULL,
  before JSONB NOT NULL,
  approved_by_name TEXT,
  approved_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  undone_by_name TEXT,
  undone_at TIMESTAMPTZ(6)
);
CREATE INDEX IF NOT EXISTS rm_clubbed_indents_status_idx ON rm_clubbed_indents (status, id);
