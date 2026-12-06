-- Puja 06-12-2026 (Aanchal receipts AIL/P/26-27/1340, 1344): purchase position, mail POs, supplier length steps,
-- receipt weights. Additive and idempotent (safe to run again from /admin/maintenance).

-- Receipt lot weight = standard kg (measured length x nos x section master kg/m). A typed weighbridge figure is kept
-- apart here as information (shown with its difference), never used as the lot kg.
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS weighed_kg numeric(14,3);

-- Supplier length step at receipt: the ordered length is rounded UP to this step before the +tolerance check
-- (5496 mm ordered -> 5500 mm; 5510 mm received = OK). 0 = off.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('RM_SUPPLY_STEP_MM', '100', 'RM receipt: supplier cuts custom lengths in steps of (mm) – ordered length rounded up before the + tolerance check (0 = off)', 'Purchase', FALSE)
ON CONFLICT (key) DO NOTHING;
