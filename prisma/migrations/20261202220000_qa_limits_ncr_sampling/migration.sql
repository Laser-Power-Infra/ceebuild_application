-- QA phase 2 (Puja 01-12-2026 msg 2, Satya's QC formats): check-line limits + sampling master,
-- NCR register (F-10), 4.1 release per fab lot. Additive only.

CREATE TABLE IF NOT EXISTS qa_check_lines (
  id              SERIAL PRIMARY KEY,
  code            TEXT NOT NULL UNIQUE,
  label           TEXT NOT NULL,
  qap_sl          TEXT,
  form            TEXT NOT NULL,
  stage           TEXT,
  reading_keys    TEXT NOT NULL,
  ref_key         TEXT,
  min_value       NUMERIC(14,3),
  max_value       NUMERIC(14,3),
  tol_minus       NUMERIC(14,3),
  tol_plus        NUMERIC(14,3),
  tol_pct         BOOLEAN NOT NULL DEFAULT FALSE,
  unit            TEXT,
  sampling        TEXT NOT NULL DEFAULT 'NONE',
  sample_n        INTEGER,
  sample_m        INTEGER,
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  remarks         TEXT,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO qa_check_lines (code, label, qap_sl, form, stage, reading_keys, ref_key, min_value, max_value, tol_minus, tol_plus, tol_pct, unit, sampling, sample_n, sample_m, sort_order, remarks) VALUES
  ('RM_KGM', 'Mass per metre vs standard', '1.3', 'RM_INCOMING', NULL, 'actKgM', 'stdKgM', NULL, NULL, 2.5, 2.5, TRUE, 'kg/m', 'PER_HEAT', 1, NULL, 10, 'Default IS 1852 band - confirm with the Rev 3 spec'),
  ('CUT_LEN', 'Cut length vs drawing', '2.3', 'STAGE', 'CUTTING', 'actLength', 'drgLength', NULL, NULL, 2, 2, FALSE, 'mm', 'N_PER_M', 1, 10, 20, 'Default IS 7215 - confirm with the Rev 3 spec'),
  ('HOLE_DIA', 'Hole diameter', '2.4', 'STAGE', 'DRILLING', 'holeDia', NULL, NULL, NULL, 0, 1, FALSE, 'mm', 'N_PER_M', 1, 10, 30, 'Entered as req / act'),
  ('HOLE_PITCH', 'Hole pitch / gauge', '2.4', 'STAGE', 'DRILLING', 'pitch', NULL, NULL, NULL, 1, 1, FALSE, 'mm', 'NONE', NULL, NULL, 31, 'Entered as req / act'),
  ('FITUP_DIM', 'Fit-up overall dimension', '2.6', 'STAGE', 'FIT_UP', 'dimension', NULL, NULL, NULL, 3, 3, FALSE, 'mm', 'PER_LOT', 1, NULL, 40, 'Entered as req / act'),
  ('WELD_LEN', 'Weld length', '3.2', 'STAGE', 'WELDING', 'weldLenAct', 'weldLenReq', NULL, NULL, 0, NULL, FALSE, 'mm', 'NONE', NULL, NULL, 50, 'No negative tolerance'),
  ('WELD_FILLET', 'Fillet size', '3.2', 'STAGE', 'WELDING', 'filletAct', 'filletReq', NULL, NULL, 0, NULL, FALSE, 'mm', 'N_PER_M', 1, 10, 51, 'No negative tolerance'),
  ('GALV_EACH', 'Coating thickness - each reading', '5.4', 'GALVANIZING', NULL, 'r1,r2,r3,r4,r5', NULL, 70, NULL, NULL, NULL, FALSE, 'µm', 'PER_LOT', 3, NULL, 60, 'Default ISO 1461 local minimum (over 6 mm) - confirm'),
  ('GALV_MEAN', 'Coating thickness - mean', '5.4', 'GALVANIZING', NULL, 'MEAN', 'header.requiredMicron', 85, NULL, 0, NULL, FALSE, 'µm', 'NONE', NULL, NULL, 61, 'Mean at least the required mean on the format (else 85)')
ON CONFLICT (code) DO NOTHING;

CREATE TABLE IF NOT EXISTS qa_ncrs (
  id                       SERIAL PRIMARY KEY,
  ncr_no                   TEXT NOT NULL UNIQUE,
  order_id                 INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  qa_record_id             INTEGER REFERENCES qa_records(id) ON DELETE SET NULL,
  check_codes              TEXT,
  lot_type                 TEXT NOT NULL,
  lot_id                   INTEGER,
  lot_label                TEXT,
  mark_no                  TEXT,
  stage                    TEXT,
  raised_date              DATE NOT NULL,
  defect                   TEXT NOT NULL,
  readings                 JSONB NOT NULL DEFAULT '[]',
  auto                     BOOLEAN NOT NULL DEFAULT FALSE,
  status                   TEXT NOT NULL DEFAULT 'OPEN',
  disposition              TEXT,
  disposition_approved_by  TEXT,
  root_cause               TEXT,
  corrective_action        TEXT,
  closed_by_name           TEXT,
  closed_date              DATE,
  void_reason              TEXT,
  created_by_name          TEXT,
  created_at               TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at               TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qa_ncrs_order_idx ON qa_ncrs(order_id);
CREATE INDEX IF NOT EXISTS qa_ncrs_record_idx ON qa_ncrs(qa_record_id);

CREATE TABLE IF NOT EXISTS qa_fab_lot_releases (
  id               SERIAL PRIMARY KEY,
  order_id         INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  release_no       TEXT NOT NULL UNIQUE,
  released_date    DATE NOT NULL,
  lines            JSONB NOT NULL DEFAULT '[]',
  records_note     TEXT,
  released_by_name TEXT,
  voided_at        TIMESTAMPTZ,
  void_reason      TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qa_fab_lot_releases_order_idx ON qa_fab_lot_releases(order_id);
