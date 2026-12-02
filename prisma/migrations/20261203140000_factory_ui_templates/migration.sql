-- Factory / quality screens aligned with Puja's UI templates rev 1 (02-12-2026), FAC-04 Maintenance job card:
-- "Done / Not done + remark" and "Photo" per job card line. Additive only (new table, keyed by the line).
CREATE TABLE IF NOT EXISTS maintenance_line_outcomes (
  id               SERIAL PRIMARY KEY,
  line_id          INTEGER NOT NULL,
  not_done         BOOLEAN NOT NULL DEFAULT false,
  remark           TEXT,
  photo_key        TEXT,
  photo_name       TEXT,
  updated_by_name  TEXT,
  updated_at       TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS maintenance_line_outcomes_line_key ON maintenance_line_outcomes (line_id);
