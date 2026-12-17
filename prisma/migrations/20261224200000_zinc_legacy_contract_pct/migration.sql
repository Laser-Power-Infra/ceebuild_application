-- Old zinc register: the % written in the register and the contract % side by side (Puja 17-12-2026). zinc_pct = the %
-- counted = the lower of the two. Additive only.
ALTER TABLE "zinc_legacy_lines" ADD COLUMN IF NOT EXISTS "register_pct" DECIMAL(8, 3);
ALTER TABLE "zinc_legacy_lines" ADD COLUMN IF NOT EXISTS "contract_pct" DECIMAL(8, 3);
