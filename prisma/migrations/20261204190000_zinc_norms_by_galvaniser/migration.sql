-- Zinc norm by thickness per galvaniser with approval (user 04-12-2026). Take a DB backup before applying.
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS party_id integer NULL;           -- galvaniser (party_master)
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'PENDING'; -- PENDING | APPROVED | REJECTED
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS effective_to date NULL;
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS approved_by text NULL;
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS approved_at timestamptz NULL;
ALTER TABLE galv_zinc_norms ADD COLUMN IF NOT EXISTS reject_remark text NULL;
-- The old (thickness from, effective from) key cannot hold one slab per galvaniser.
ALTER TABLE galv_zinc_norms DROP CONSTRAINT IF EXISTS galv_zinc_norms_thk_from_mm_effective_from_key;
DROP INDEX IF EXISTS galv_zinc_norms_thk_from_mm_effective_from_key;
CREATE INDEX IF NOT EXISTS galv_zinc_norms_party_idx ON galv_zinc_norms (party_id, status, effective_from);
-- Existing rows become the starting slabs of the default galvaniser (Sinha), pending confirmation.
UPDATE galv_zinc_norms SET party_id = (
    SELECT id FROM party_master WHERE name ILIKE '%sinha%' AND 'GALVANISER' = ANY(vendor_types) ORDER BY id LIMIT 1
  ), status = 'PENDING'
  WHERE party_id IS NULL;
-- The norm version used on an OUT lot is kept with the lot (later norm changes never alter old lots).
ALTER TABLE galv_challan_ext ADD COLUMN IF NOT EXISTS zinc_norm_snapshot jsonb NULL;
