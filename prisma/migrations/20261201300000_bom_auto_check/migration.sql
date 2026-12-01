-- Automated BOM check per docket (Puja Agarwal, GM, 01-12-2026). Additive only.
-- One run per BOM version of a docket (fingerprint), one result row per check C1 to C12.

CREATE TABLE IF NOT EXISTS bom_check_runs (
  id                SERIAL PRIMARY KEY,
  docket_id         INTEGER NOT NULL,
  docket_no         TEXT,
  fingerprint       TEXT NOT NULL,
  bom_ids           JSONB NOT NULL DEFAULT '[]'::jsonb,
  trigger           TEXT NOT NULL,
  trigger_detail    TEXT,
  triggered_by_name TEXT,
  status            TEXT NOT NULL,
  hard_fail         BOOLEAN NOT NULL DEFAULT false,
  pass_count        INTEGER NOT NULL DEFAULT 0,
  fail_count        INTEGER NOT NULL DEFAULT 0,
  na_count          INTEGER NOT NULL DEFAULT 0,
  pending_count     INTEGER NOT NULL DEFAULT 0,
  ai_calls          INTEGER NOT NULL DEFAULT 0,
  ai_model          TEXT,
  explanation_source TEXT,
  mail_status       TEXT,
  mail_error        TEXT,
  decided_by_name   TEXT,
  decided_at        TIMESTAMP(3),
  decision_remarks  TEXT,
  superseded_by_id  INTEGER,
  created_at        TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS bom_check_runs_docket_idx ON bom_check_runs (docket_id, id);

CREATE TABLE IF NOT EXISTS bom_check_results (
  id           SERIAL PRIMARY KEY,
  run_id       INTEGER NOT NULL REFERENCES bom_check_runs(id) ON DELETE CASCADE,
  check_code   TEXT NOT NULL,
  title        TEXT NOT NULL,
  status       TEXT NOT NULL,
  hard_fail    BOOLEAN NOT NULL DEFAULT false,
  reason       TEXT NOT NULL,
  explanation  TEXT,
  details      JSONB NOT NULL DEFAULT '{}'::jsonb,
  source_refs  JSONB NOT NULL DEFAULT '[]'::jsonb
);
CREATE INDEX IF NOT EXISTS bom_check_results_run_idx ON bom_check_results (run_id);

-- AI reading of a drawing / GTP file, cached by the file hash: the same file is never read twice.
CREATE TABLE IF NOT EXISTS drawing_ai_extracts (
  id              SERIAL PRIMARY KEY,
  sha256          TEXT NOT NULL UNIQUE,
  file_name       TEXT,
  s3_key          TEXT,
  mime_type       TEXT,
  model           TEXT,
  capture         JSONB NOT NULL,
  created_by_name TEXT,
  created_at      TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);

ALTER TABLE drawing_captures ADD COLUMN IF NOT EXISTS file_sha256 TEXT;

-- Who approves a failed BOM check (mail + approval page).
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS bom_check_approver_email TEXT NOT NULL DEFAULT 'puja.agarwal@laserpowerinfra.com';

-- Tolerances of the BOM check, dated in the Costing Master (kind BOM_CHECK). Inserted once.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, created_by_name)
SELECT 'BOM_CHECK', s.subject, s.value, s.unit, DATE '2026-12-01', 'Puja Agarwal 01-12-2026 (BOM auto-check)', 'migration'
FROM (VALUES
  ('LEN_TOL_MM', 2, 'mm'),
  ('WT_TOL_PCT', 2, '%'),
  ('HIST_WT_PCT', 5, '%'),
  ('KGM_TOL_PCT', 0.5, '%'),
  ('RATE_BAND_PCT', 5, '%'),
  ('RATE_BAND_MONTHS', 6, 'months')
) AS s(subject, value, unit)
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = 'BOM_CHECK' AND c.subject = s.subject);
