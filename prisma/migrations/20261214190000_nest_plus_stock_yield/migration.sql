-- RM indent nesting (Puja 09-12-2026, KESCo N926Y-00023 IND-26-1: 99.6 MT for an 83 MT BOM).
-- A. Bars are supplied plus-only (+20 to +30 mm): pieces per bar (standard and custom) are decided on the
--    ordered length + nest_supply_plus_mm (2 x 3000 + 3 kerf fits a 6000 bar). 0 = ordered length exactly.
-- B. A store stock / offcut bar is used on an indent only when the pieces on it use at least
--    stock_min_yield_pct of its length (no whole 6 m store bar for three 20 mm plates). 0 = any yield.
-- Additive / idempotent (can be applied from Admin > Maintenance). Before it the app uses 20 mm / 60 %.
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS nest_supply_plus_mm INT DEFAULT 20;
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS stock_min_yield_pct NUMERIC(5,2) DEFAULT 60;
UPDATE plan_settings SET nest_supply_plus_mm = 20 WHERE nest_supply_plus_mm IS NULL;
UPDATE plan_settings SET stock_min_yield_pct = 60 WHERE stock_min_yield_pct IS NULL;
