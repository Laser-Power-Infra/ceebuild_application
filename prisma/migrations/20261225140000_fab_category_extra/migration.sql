-- Puja 25-12-2026: fabrication items split into DISTRIBUTION / SUBSTATION_TX; substation + transmission structures
-- carry an extra Rs 10/kg fabrication (material bringing / handling) – Costing Master FAB_EXTRA, editable with date.
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS fab_category TEXT;
ALTER TABLE "iteam-table" ADD COLUMN IF NOT EXISTS fab_category_source TEXT;
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, owner, created_by_name)
SELECT 'FAB_EXTRA', 'SUBSTATION_TX', 10, 'Rs/kg', DATE '2026-12-25', 'Puja 25-12-2026 (voice): min Rs 10/kg extra fabrication for substation / transmission structures – material bringing and handling', 'Puja', 'Puja Agarwal'
WHERE NOT EXISTS (SELECT 1 FROM cost_rates WHERE kind = 'FAB_EXTRA' AND subject = 'SUBSTATION_TX');
