-- RM receipt weight limit (Puja 06-12-2026, fix list 16: "318 nos ISMC 75x40 x 5940 mm shown 13.6 kg, should be
-- ~12.8 MT"). A typed (weighed) lot weight further than RECEIPT_WT_PCT from the standard weight (length x nos x
-- section master kg/m) is refused at entry and corrected by the maintenance job RM_FIX_0612. Additive, idempotent.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, owner, created_by_name)
SELECT v.kind, v.subject, v.value, v.unit, DATE '2026-12-06', 'Puja Agarwal 06-12-2026 (RM receipt weight check)', 'Puja', 'migration'
FROM (VALUES
  ('BOM_CHECK', 'RECEIPT_WT_PCT', 25::numeric, '%')
) AS v(kind, subject, value, unit)
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = v.kind AND c.subject = v.subject);
