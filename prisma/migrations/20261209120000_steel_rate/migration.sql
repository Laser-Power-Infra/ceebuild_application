-- Steel rate logic (Puja 06-12-2026, gate-sheet analysis): quantity slabs, size extras, market index, firm-rate age
-- and enquiry rules in the Costing Master; regular suppliers + enquiry auto-send in plan_settings.
-- Rates Rs/kg excluding GST, landed Dhulagarh, full-truck (10 MT+) basis. Additive, idempotent.
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS rm_regular_suppliers TEXT NOT NULL DEFAULT 'Aanchal Ispat, Sanjay Steel';
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS rm_enquiry_autosend BOOLEAN NOT NULL DEFAULT true;

INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, rate_type, owner, created_by_name)
SELECT v.kind, v.subject, v.value, v.unit, DATE '2026-12-06', 'Steel rate logic 06-12-2026 (gate-sheet analysis)', 'ESTIMATE', 'Purchase – Baptu', 'migration'
FROM (VALUES
  ('RM_LOT_EXTRA', 'TRUCK_10MT', 0::numeric, 'Rs/kg'),
  ('RM_LOT_EXTRA', 'PART_5MT', 1.50, 'Rs/kg'),
  ('RM_LOT_EXTRA', 'SMALL_1MT', 3.50, 'Rs/kg'),
  ('RM_LOT_EXTRA', 'LOOSE', 5.00, 'Rs/kg'),
  ('RM_LOT_EXTRA', 'SHORT_CUT_LINE', 0.50, 'Rs/kg'),
  ('RM_LOT_SLAB_KG', 'TRUCK_10MT', 10000, 'kg'),
  ('RM_LOT_SLAB_KG', 'PART_5MT', 5000, 'kg'),
  ('RM_LOT_SLAB_KG', 'SMALL_1MT', 1000, 'kg'),
  ('RM_SIZE_EXTRA', 'FLAT25X3', 5.50, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT30X3', 5.50, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT25X6', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT30X5', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT30X6', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT35X6', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT40X5', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT40X6', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT50X10', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT75X8', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT100X10', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'FLAT150X10', 3.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'ISMC125X65', 1.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'ISMC150X75', 1.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'ISMC200X100', 1.00, 'Rs/kg'),
  ('RM_SIZE_EXTRA', 'ISA90X90X6', 1.50, 'Rs/kg'),
  ('RM_FIRM_MAX_DAYS', 'DEFAULT', 30, 'days'),
  ('RM_AUTO_MAX_MOVE_PCT', 'DEFAULT', 5, '%'),
  ('RM_ENQUIRY_MIN_MT', 'DEFAULT', 10, 'MT'),
  ('RM_REPLY_WAIT_DAYS', 'DEFAULT', 3, 'days')
) AS v(kind, subject, value, unit)
WHERE NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = v.kind AND c.subject = v.subject);

-- Angles 90x90x6 and larger on the RM purchase list: +1.50 Rs/kg size extra.
INSERT INTO cost_rates (kind, subject, value, unit, effective_from, source, rate_type, owner, created_by_name)
SELECT 'RM_SIZE_EXTRA', p.section_key, 1.50, 'Rs/kg', DATE '2026-12-06', 'Steel rate logic 06-12-2026 (gate-sheet analysis)', 'ESTIMATE', 'Purchase – Baptu', 'migration'
FROM rm_purchase_items p
WHERE p.section_key ~ '^ISA[0-9]+X'
  AND substring(p.section_key FROM '^ISA([0-9]+)X')::int >= 90
  AND NOT EXISTS (SELECT 1 FROM cost_rates c WHERE c.kind = 'RM_SIZE_EXTRA' AND c.subject = p.section_key);
