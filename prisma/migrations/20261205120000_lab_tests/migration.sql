-- Chemical / mechanical tests on weekly production lots (user 05-12-2026). Additive only; existing data untouched.
-- Take a DB backup before applying.

-- Test parameter master (Admin → Masters → Test parameters). Any change = a new row PENDING until an Admin approves.
CREATE TABLE IF NOT EXISTS test_param_master (
  id             serial PRIMARY KEY,
  grade          text NOT NULL,
  section_type   text NULL,            -- NULL = all section types
  thk_from_mm    numeric(6,2) NULL,
  thk_to_mm      numeric(6,2) NULL,    -- NULL = no upper bound
  kind           text NOT NULL,        -- CHEM | MECH
  param          text NOT NULL,        -- C, Mn, S, P, Si, CE | YS, UTS, EL, BEND
  unit           text NULL,
  min_value      numeric(12,4) NULL,
  max_value      numeric(12,4) NULL,
  tol_plus       numeric(12,4) NULL,   -- permitted variation above the max (product analysis)
  tol_minus      numeric(12,4) NULL,   -- permitted variation below the min
  is_no          text NULL,
  clause         text NULL,            -- clause / table of the IS
  effective_from date NOT NULL DEFAULT '2026-01-01',
  effective_to   date NULL,
  status         text NOT NULL DEFAULT 'PENDING', -- PENDING | APPROVED | REJECTED
  note           text NULL,
  created_by     text NULL,
  created_at     timestamptz NOT NULL DEFAULT now(),
  approved_by    text NULL,
  approved_at    timestamptz NULL
);
CREATE INDEX IF NOT EXISTS test_param_master_kind_idx ON test_param_master (kind, grade, status);

-- Pre-fill IS 2062 E250 Gr B – PENDING: CLAUDE.md R86, grade test limits are not applied until Kalyan verifies them
-- (values, tolerances and the IS clause / table) and an Admin approves each row.
INSERT INTO test_param_master (grade, kind, param, unit, min_value, max_value, tol_plus, tol_minus, thk_from_mm, thk_to_mm, is_no, clause, note, created_by)
SELECT * FROM (VALUES
  ('E250 BR', 'CHEM', 'C',   '%',   NULL::numeric, 0.22::numeric,  0.02::numeric,  NULL::numeric, NULL::numeric, NULL::numeric, 'IS 2062:2011', NULL, 'To verify (Kalyan): max and product-analysis variation', 'system pre-fill'),
  ('E250 BR', 'CHEM', 'Mn',  '%',   NULL, 1.50,  0.05,  NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan)', 'system pre-fill'),
  ('E250 BR', 'CHEM', 'S',   '%',   NULL, 0.045, 0.005, NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan)', 'system pre-fill'),
  ('E250 BR', 'CHEM', 'P',   '%',   NULL, 0.045, 0.005, NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan)', 'system pre-fill'),
  ('E250 BR', 'CHEM', 'Si',  '%',   NULL, 0.40,  0.03,  NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan)', 'system pre-fill'),
  ('E250 BR', 'CHEM', 'CE',  '%',   NULL, 0.41,  NULL,  NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan): no product-analysis variation assumed', 'system pre-fill'),
  ('E250 BR', 'MECH', 'UTS', 'MPa', 410,  NULL,  NULL,  NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan)', 'system pre-fill'),
  ('E250 BR', 'MECH', 'YS',  'MPa', 250,  NULL,  NULL,  NULL, 0,    20,   'IS 2062:2011', NULL, 'To verify (Kalyan): thickness < 20 mm', 'system pre-fill'),
  ('E250 BR', 'MECH', 'YS',  'MPa', 240,  NULL,  NULL,  NULL, 20,   40,   'IS 2062:2011', NULL, 'To verify (Kalyan): thickness 20–40 mm', 'system pre-fill'),
  ('E250 BR', 'MECH', 'YS',  'MPa', 230,  NULL,  NULL,  NULL, 40,   NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan): thickness > 40 mm', 'system pre-fill'),
  ('E250 BR', 'MECH', 'EL',  '%',   23,   NULL,  NULL,  NULL, NULL, NULL, 'IS 2062:2011', NULL, 'To verify (Kalyan): gauge length 5.65√So', 'system pre-fill')
) AS v(grade, kind, param, unit, min_value, max_value, tol_plus, tol_minus, thk_from_mm, thk_to_mm, is_no, clause, note, created_by)
WHERE NOT EXISTS (SELECT 1 FROM test_param_master);

-- Measured values (never prefilled) per lot sample and parameter.
CREATE TABLE IF NOT EXISTS lab_test_results (
  id          serial PRIMARY KEY,
  kind        text NOT NULL,
  lot_no      text NOT NULL,
  sample_no   text NOT NULL,
  order_id    integer NOT NULL,
  section_key text NOT NULL,
  mark_no     text NULL,
  heat_no     text NULL,
  param       text NOT NULL,
  value       numeric(14,4) NOT NULL,
  unit        text NULL,
  result      text NOT NULL,          -- PASS_LIMIT | PASS_TOL | FAIL | NO_LIMIT
  master_id   integer NULL,
  limit_text  text NULL,              -- the limit / tolerance shown when judged (kept with the result)
  source      text NOT NULL DEFAULT 'LAB', -- LAB | MILL
  entered_by  text NULL,
  entered_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS lab_test_results_lot_idx ON lab_test_results (kind, lot_no, sample_no);
CREATE INDEX IF NOT EXISTS lab_test_results_order_idx ON lab_test_results (order_id);

-- Overall per sample (lot = all its samples) with who / when and the NCR raised on a fail.
CREATE TABLE IF NOT EXISTS lab_test_samples (
  id         serial PRIMARY KEY,
  kind       text NOT NULL,
  lot_no     text NOT NULL,
  sample_no  text NOT NULL,
  order_id   integer NOT NULL,
  heat_no    text NULL,
  result     text NOT NULL,           -- PASS | FAIL | PENDING
  ncr_id     integer NULL,
  decided_by text NULL,
  decided_at timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS lab_test_samples_key ON lab_test_samples (kind, lot_no, sample_no);
