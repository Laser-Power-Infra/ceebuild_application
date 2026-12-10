-- Stock assign requests auto-approved on rules (Puja 09-12-2026: "if confusion it comes to me, or wastage more than 5 %
-- comes to me"). A. plan_settings.stock_assign_auto_max_scrap_pct: wastage above this % of the bar = Puja (default 5).
-- B. plan_settings.stock_assign_tie_pct: another order fitting the same bars within this many percentage points of
-- scrap (equal / higher priority) = confusion = Puja (default 1).
-- Additive / idempotent (can be applied from Admin > Maintenance). Before it the app uses 5 % and 1 pt.
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS stock_assign_auto_max_scrap_pct NUMERIC(5,2) DEFAULT 5;
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS stock_assign_tie_pct NUMERIC(5,2) DEFAULT 1;
UPDATE plan_settings SET stock_assign_auto_max_scrap_pct = 5 WHERE stock_assign_auto_max_scrap_pct IS NULL;
UPDATE plan_settings SET stock_assign_tie_pct = 1 WHERE stock_assign_tie_pct IS NULL;
