-- Location (yard / rack) of a received RM lot, typed at inward (Puja 21-12-2026); shown on cutting cards. Additive.
ALTER TABLE rm_receipt_lots ADD COLUMN IF NOT EXISTS location text;
