-- Fix 22 (Puja 06-12-2026): required lab instruments, pre-populated from the QA check lines and the post-galvanising
-- tests, each with its required spec (editable master). Satya marks each as available with the instrument from the
-- F-09 register (make, serial, range, calibration); missing / not matching = "To arrange"; Puja approves only spec
-- mismatches (approval_requests INSTRUMENT_SPEC). Additive and idempotent; read by the app with guarded raw SQL.
-- Also Fix 23: one name for the stage "Marking / numbering" in the machine stages master.

CREATE TABLE IF NOT EXISTS lab_instrument_needs (
  id                  SERIAL PRIMARY KEY,
  code                TEXT NOT NULL UNIQUE,
  label               TEXT NOT NULL,
  instrument_type     TEXT NOT NULL,
  -- qa_check_lines codes / post-galvanising test codes (PREECE, ADHESION), comma-separated
  check_codes         TEXT NOT NULL DEFAULT '',
  source              TEXT NOT NULL DEFAULT 'CHECK_LINE',
  -- required spec per instrument_types.spec_fields key, e.g. {"rangeMm":"300","leastCountMm":"0.02"}
  required_specs      JSONB NOT NULL DEFAULT '{}',
  required_text       TEXT,
  sort_order          INT NOT NULL DEFAULT 0,
  active              BOOLEAN NOT NULL DEFAULT TRUE,
  -- Satya's marking: TO_CHECK | AVAILABLE | NOT_AVAILABLE
  availability        TEXT NOT NULL DEFAULT 'TO_CHECK',
  instrument_id       INT REFERENCES qa_instruments(id) ON DELETE SET NULL,
  -- instrument spec vs required: OK | MISMATCH | INCOMPLETE
  spec_status         TEXT,
  spec_notes          TEXT,
  -- Puja's decision on a mismatch: PENDING | APPROVED | REJECTED
  spec_approval       TEXT,
  approval_request_id INT,
  remarks             TEXT,
  marked_by_name      TEXT,
  marked_at           TIMESTAMPTZ,
  updated_by_name     TEXT,
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO instrument_types (code, label, spec_fields, interval_months) VALUES
  ('PREECE_KIT', 'Preece test kit (CuSO4 solution, thermometer, timer)', '[{"key":"tempRangeC","label":"Thermometer range","unit":"°C","rule":"MIN"},{"key":"tempLeastCountC","label":"Thermometer least count","unit":"°C","rule":"MAX"}]', 12),
  ('ADHESION_KIT', 'Adhesion test kit (pivoted hammer / knife)', '[{"key":"hammerMassG","label":"Hammer mass","unit":"g","rule":"EQ"}]', 12)
ON CONFLICT (code) DO NOTHING;

-- Default required specs (Satya / Puja edit them in the master; QAP Rev 3 governs).
INSERT INTO lab_instrument_needs (code, label, instrument_type, check_codes, source, required_specs, required_text, sort_order, updated_by_name) VALUES
  ('COATING_GAUGE', 'Coating thickness gauge (DFT)', 'DFT_GAUGE', 'GALV_EACH,GALV_MEAN', 'POST_GALV', '{"rangeMicron":"1000","resolutionMicron":"1"}', 'Default – confirm with the QAP', 10, 'migration'),
  ('VERNIER', 'Vernier caliper', 'VERNIER', 'HOLE_DIA,HOLE_PITCH', 'CHECK_LINE', '{"rangeMm":"300","leastCountMm":"0.02"}', 'Default – confirm with the QAP', 20, 'migration'),
  ('TAPE', 'Measuring tape', 'TAPE', 'CUT_LEN,FITUP_DIM,WELD_LEN', 'CHECK_LINE', '{"rangeM":"10","leastCountMm":"1"}', 'Default – confirm with the QAP', 30, 'migration'),
  ('WELD_GAUGE', 'Weld fillet gauge', 'WELD_GAUGE', 'WELD_FILLET', 'CHECK_LINE', '{"rangeMm":"20","leastCountMm":"1"}', 'Default – confirm with the QAP', 40, 'migration'),
  ('WEIGH_SCALE', 'Weighing scale (mass per metre)', 'WEIGH_SCALE', 'RM_KGM', 'CHECK_LINE', '{"capacityKg":"100","readabilityKg":"0.05"}', 'Default – confirm with the QAP', 50, 'migration'),
  ('PREECE_KIT', 'Preece test kit', 'PREECE_KIT', 'PREECE', 'POST_GALV', '{"tempRangeC":"50","tempLeastCountC":"1"}', 'Or a NABL lab report (QAP 5.5)', 60, 'migration'),
  ('ADHESION_KIT', 'Adhesion test (pivoted hammer / knife)', 'ADHESION_KIT', 'ADHESION', 'POST_GALV', '{}', 'As per IS 2629 – set the spec', 70, 'migration')
ON CONFLICT (code) DO NOTHING;

-- Fix 23: "Numbering" stage = "Marking / numbering" (only when that name is not already taken).
INSERT INTO "edit-logs" (table_name, record_id, field_name, old_value, new_value, user_name)
SELECT 'machine_stages', s.id, 'name', s.name, 'Marking / numbering', 'system:migration 20261211150000'
FROM machine_stages s
WHERE s.name = 'Numbering' AND NOT EXISTS (SELECT 1 FROM machine_stages x WHERE x.name = 'Marking / numbering');
UPDATE machine_stages SET name = 'Marking / numbering', hi_name = 'मार्किंग / नंबरिंग', updated_by_name = 'migration', updated_at = now()
WHERE name = 'Numbering' AND NOT EXISTS (SELECT 1 FROM machine_stages x WHERE x.name = 'Marking / numbering');
