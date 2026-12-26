-- Puja 25-12-2026: despatch below 1 MT is freighted by courier (Rs/kg per destination state), not by truck.
-- Threshold in the Costing Master (COURIER_RULE MAX_KG, dated, editable). The courier Rs/kg (FREIGHT_COURIER) is
-- entered by Admin per state / DEFAULT; until then such costings flag "Courier rate missing – freight not included".
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, owner, created_by_name)
SELECT 'COURIER_RULE', 'MAX_KG', 1000, 'kg', DATE '2026-12-25', 'Puja 25-12-2026 (voice): quantity below 1 MT goes by courier', 'Puja', 'migration'
WHERE NOT EXISTS (SELECT 1 FROM cost_rates WHERE kind = 'COURIER_RULE' AND subject = 'MAX_KG');
