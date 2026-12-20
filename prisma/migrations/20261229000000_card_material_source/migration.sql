-- Material / location / received-from per production card (Puja 21-12-2026). Additive, idempotent.
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS material_source text;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS material_location text;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS material_from text;
