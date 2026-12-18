-- Kanta part weighments (Puja 18-12-2026): a truck with two UoM groups is weighed after each group is loaded.
-- weighbridge_slips.kind now also takes PART1..PART4 (between EMPTY and the final LOADED); part_label = what was loaded
-- before that weighment (e.g. "kg items – channels"). Additive and idempotent.
ALTER TABLE weighbridge_slips ADD COLUMN IF NOT EXISTS part_label TEXT;
