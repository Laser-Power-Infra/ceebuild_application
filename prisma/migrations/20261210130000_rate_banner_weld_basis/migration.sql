-- Costing-page rate banner + welding content (Puja 06-12-2026). Additive, idempotent.

-- 1. Rate age limits on the costing page (Costing Master RATE_AGE_DAYS): up to OK_DAYS no flag, over RED_DAYS red
--    (the offer PDF is blocked unless an Admin overrides with a reason), amber in between.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, owner, created_by_name)
SELECT v.kind, v.subject, v.value, v.unit, DATE '2026-12-06', 'Puja Agarwal 06-12-2026 (costing-page rate banner)', 'Puja', 'migration'
FROM (VALUES
  ('RATE_AGE_DAYS', 'OK_DAYS', 7::numeric, 'days'),
  ('RATE_AGE_DAYS', 'RED_DAYS', 30::numeric, 'days')
) AS v(kind, subject, value, unit)
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = v.kind AND c.subject = v.subject);

-- Admin override of the offer PDF block for rates older than RED_DAYS: covers the red rates of that moment.
CREATE TABLE IF NOT EXISTS offer_rate_overrides (
  id              SERIAL PRIMARY KEY,
  docket_id       INTEGER NOT NULL,
  rate_ids        INTEGER[] NOT NULL DEFAULT '{}',
  reason          TEXT NOT NULL,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS offer_rate_overrides_docket_idx ON offer_rate_overrides (docket_id, id DESC);

-- 2. Welding content. Cost of the welded portion per weld-m + extra zinc pick-up of welded parts: ESTIMATE
--    defaults, to be confirmed / edited by Puja in the Costing Master.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, rate_type, owner, created_by_name)
SELECT v.kind, v.subject, v.value, v.unit, DATE '2026-12-06', 'ESTIMATE default 06-12-2026 – Puja to confirm', 'ESTIMATE', 'Puja', 'migration'
FROM (VALUES
  ('WELD_COST', 'LABOUR_PER_M', 18::numeric, 'Rs/m'),
  ('WELD_COST', 'CONSUMABLE_PER_M', 15::numeric, 'Rs/m'),
  ('WELD_COST', 'GRINDING_PER_M', 5::numeric, 'Rs/m'),
  ('WELD_COST', 'EXTRA_ZINC_PCT', 1.5::numeric, '%'),
  ('WELD_BASIS', 'SAFE_WELDED_PCT', 50::numeric, '%'),
  ('WELD_BASIS', 'SAFE_WELD_M_PER_MT', 60::numeric, 'm/MT'),
  ('WELD_BASIS', 'SAFE_JOINTS_PER_MT', 120::numeric, 'nos/MT')
) AS v(kind, subject, value, unit)
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = v.kind AND c.subject = v.subject);

-- Re-price limit (Puja: difference over 5 % between the approved BOM's welded % and the priced basis).
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, owner, created_by_name)
SELECT 'WELD_BASIS', 'REPRICE_TOL_PCT', 5, '%', DATE '2026-12-06', 'Puja Agarwal 06-12-2026 (re-price over 5 %)', 'Puja', 'migration'
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = 'WELD_BASIS' AND c.subject = 'REPRICE_TOL_PCT');

-- Welding basis per enquiry / docket (given by the client, or the accepted assumption).
CREATE TABLE IF NOT EXISTS docket_weld_basis (
  docket_id       INTEGER PRIMARY KEY,
  welded_pct      NUMERIC(6, 2) NOT NULL,
  weld_m_per_mt   NUMERIC(10, 2),
  joints_per_mt   NUMERIC(10, 2),
  source          TEXT NOT NULL,
  label           TEXT,
  drawing_ref     TEXT,
  note            TEXT,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- Per-client memory: the client's usual welded ratio, pre-filled on the next enquiry.
CREATE TABLE IF NOT EXISTS party_weld_profile (
  party_key       TEXT PRIMARY KEY,
  party_name      TEXT,
  welded_pct      NUMERIC(6, 2) NOT NULL,
  weld_m_per_mt   NUMERIC(10, 2),
  joints_per_mt   NUMERIC(10, 2),
  from_docket_id  INTEGER,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
