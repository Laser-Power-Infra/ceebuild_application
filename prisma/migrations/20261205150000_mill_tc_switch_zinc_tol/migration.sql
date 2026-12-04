-- User 05-12-2026. Additive only.
-- Per order: does the order's QAP accept the mill TC? (Yes by default; e.g. LCC Chheligada PO 42008150 QAP Rev 3 =
-- mill TCs accepted, NABL only for lots without a traceable TC.) No = a mill TC never satisfies a lot.
ALTER TABLE orders ADD COLUMN IF NOT EXISTS qap_accepts_mill_tc boolean NOT NULL DEFAULT true;
-- Zinc sent vs required tolerance (±%) per galvaniser slab; 2 % by default, changed through the slab approval.
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS tol_pct numeric(6,2) NULL DEFAULT 2;
