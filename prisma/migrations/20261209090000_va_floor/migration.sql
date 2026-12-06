-- VA vs floor (Puja 06-12-2026, rule 39): per set / no. / m items are never quoted or executed under 20 % VA.
-- Costing Master kind VA_FLOOR_PCT (orders priced per kg / MT keep MIN_VA_PCT). Additive, idempotent.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, created_by_name)
SELECT 'VA_FLOOR_PCT', 'DEFAULT', 20, '%', DATE '2026-12-06', 'Puja Agarwal (rule 39: per set items 25-30 % first quote, never under 20 %)', 'migration'
WHERE NOT EXISTS (SELECT 1 FROM cost_rates WHERE kind = 'VA_FLOOR_PCT' AND subject = 'DEFAULT');
