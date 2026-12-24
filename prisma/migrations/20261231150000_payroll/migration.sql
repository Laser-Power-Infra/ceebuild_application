-- Puja 24-12-2026: Ceebuild salary / wages from the biometric punches (HR's sheets: Labour Wages computation + Salary sheet).
-- No names, rates or bank details here: people come from HR's own files uploaded on Attendance > Employee master.
CREATE TABLE IF NOT EXISTS payroll_employees (
  id              SERIAL PRIMARY KEY,
  emp_code        TEXT          NOT NULL,
  effective_from  DATE          NOT NULL,
  name            TEXT          NOT NULL,
  pay_type        TEXT          NOT NULL CHECK (pay_type IN ('STAFF','LABOUR')),
  basic           NUMERIC(12,2) NOT NULL DEFAULT 0,
  hra             NUMERIC(12,2) NOT NULL DEFAULT 0,
  other_allow     NUMERIC(12,2) NOT NULL DEFAULT 0,
  pf_applicable   BOOLEAN       NOT NULL DEFAULT true,
  esic_applicable BOOLEAN       NOT NULL DEFAULT true,
  tiffin_paid     BOOLEAN       NOT NULL DEFAULT true,
  tds_month       NUMERIC(12,2) NOT NULL DEFAULT 0,
  conveyance_day  NUMERIC(10,2) NOT NULL DEFAULT 0,
  active          BOOLEAN       NOT NULL DEFAULT true,
  source          TEXT,
  created_by      TEXT,
  created_at      TIMESTAMPTZ   NOT NULL DEFAULT now(),
  UNIQUE (emp_code, effective_from)
);

CREATE TABLE IF NOT EXISTS payroll_settings (
  key            TEXT NOT NULL,
  effective_from DATE NOT NULL,
  value          TEXT NOT NULL,
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (key, effective_from)
);
INSERT INTO payroll_settings (key, effective_from, value, created_by) VALUES
  ('HOURS_PER_DAY',   '2026-10-01', '8',     'HR sheet'),
  ('OT_MULTIPLIER',   '2026-10-01', '1.5',   'HR sheet'),
  ('OT_DAYS_DIVISOR', '2026-10-01', '30',    'HR sheet'),
  ('TIFFIN_HOURS',    '2026-10-01', '0.5',   'HR sheet'),
  ('PF_PCT',          '2026-10-01', '12',    'HR sheet'),
  ('ESIC_PCT',        '2026-10-01', '0.75',  'HR sheet'),
  ('ESIC_CEILING',    '2026-10-01', '21000', 'HR sheet'),
  ('PUNCH_ROUND_MIN', '2026-10-01', '30',    'to confirm with HR'),
  ('PT_SLABS_STAFF',  '2026-10-01', '0:0, 20001:100, 30001:140, 50001:170, 100001:208', 'HR sheet'),
  ('PT_SLABS_LABOUR', '2026-10-01', '0:0, 10001:110, 15001:130, 25001:150, 40001:200',  'HR sheet Oct-26'),
  ('PT_SLABS_LABOUR', '2026-11-01', '0:0, 20001:100, 30001:140, 50001:170, 100001:208', 'HR sheet Nov-26')
ON CONFLICT DO NOTHING;

CREATE TABLE IF NOT EXISTS payroll_holidays (
  day        DATE PRIMARY KEY,
  name       TEXT NOT NULL,
  created_by TEXT
);
-- HR Dept "Factory Holiday List-2026"
INSERT INTO payroll_holidays (day, name, created_by) VALUES
  ('2026-10-02', 'Gandhi Jayanti', 'HR list 2026'), ('2026-10-10', 'Mahalaya', 'HR list 2026'),
  ('2026-10-19', 'Maha Ashtami', 'HR list 2026'),   ('2026-10-20', 'Maha Navami', 'HR list 2026'),
  ('2026-10-21', 'Vijaya Dashami', 'HR list 2026'), ('2026-11-11', 'Bhai Dooj', 'HR list 2026'),
  ('2026-12-25', 'Christmas', 'HR list 2026')
ON CONFLICT DO NOTHING;

-- Month-wise corrections HR types today in the sheet (blank = computed).
CREATE TABLE IF NOT EXISTS payroll_adjust (
  month       DATE NOT NULL,
  emp_code    TEXT NOT NULL,
  hours       NUMERIC(8,3),
  paid_days   NUMERIC(6,2),
  extra_hours NUMERIC(8,3)  NOT NULL DEFAULT 0,
  additions   NUMERIC(12,2) NOT NULL DEFAULT 0,
  deductions  NUMERIC(12,2) NOT NULL DEFAULT 0,
  tds         NUMERIC(12,2),
  remark      TEXT,
  updated_by  TEXT,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (month, emp_code)
);

-- HR's day sheet (Factory attendance file) – used for days that have no biometric punch.
CREATE TABLE IF NOT EXISTS payroll_sheet_days (
  emp_code TEXT NOT NULL,
  day      DATE NOT NULL,
  status   TEXT,
  hours    NUMERIC(6,3) NOT NULL DEFAULT 0,
  PRIMARY KEY (emp_code, day)
);

-- HR's own result of a month, kept only to compare with the app.
CREATE TABLE IF NOT EXISTS payroll_hr_figures (
  month      DATE NOT NULL,
  emp_code   TEXT NOT NULL,
  units      NUMERIC(8,3)  NOT NULL,
  gross      NUMERIC(12,2) NOT NULL,
  deductions NUMERIC(12,2) NOT NULL,
  net        NUMERIC(12,2) NOT NULL,
  file_name  TEXT,
  PRIMARY KEY (month, emp_code)
);

CREATE TABLE IF NOT EXISTS payroll_months (
  month     DATE PRIMARY KEY,
  rows      JSONB NOT NULL,
  remark    TEXT,
  locked_by TEXT NOT NULL,
  locked_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
