-- Fable tie-break reading (Puja 21-12-2026)
ALTER TABLE part_drawing_checks ADD COLUMN IF NOT EXISTS reading_c JSONB;
ALTER TABLE part_drawing_checks ADD COLUMN IF NOT EXISTS model_c TEXT;
