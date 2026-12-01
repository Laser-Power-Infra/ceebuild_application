-- Item 26 (Puja 30-11-2026): galvanising cost in the Costing Master. Additive only.
-- A rate version can be withdrawn (kept for the costings that used it, never used again), e.g. the
-- LME-based zinc estimate replaced by the actual UIC zinc purchase rate.
ALTER TABLE cost_rates ADD COLUMN IF NOT EXISTS withdrawn_at TIMESTAMP(3);
ALTER TABLE cost_rates ADD COLUMN IF NOT EXISTS withdrawn_reason TEXT;
ALTER TABLE cost_rates ADD COLUMN IF NOT EXISTS withdrawn_by_name TEXT;

-- Galvanising spec of a BOM (e.g. "IS 2629 610 g/m2", "ISO 1461"): picks the coating mass for the
-- theoretical zinc pick-up. Blank = Costing Master COATING_GSM DEFAULT.
ALTER TABLE item_boms ADD COLUMN IF NOT EXISTS galv_spec TEXT;

-- Age limit of the zinc rate (days): older = "Zinc rate older than N days" on costing and Control Tower.
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS zinc_rate_max_age_days INTEGER NOT NULL DEFAULT 15;
