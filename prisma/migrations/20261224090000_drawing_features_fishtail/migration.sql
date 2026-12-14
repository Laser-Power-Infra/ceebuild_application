-- Rule 252 (Puja 14-12-2026, ASSAM_DRG_1412): fish-tail end A (approved drg RDSS/ASSAM/22) is a drawing feature kind.
-- The kind check of drawing_features gets FISHTAIL (the list only grows – no row is changed). Additive and idempotent
-- (can be applied from Admin › Maintenance).
ALTER TABLE drawing_features DROP CONSTRAINT IF EXISTS drawing_features_kind_chk;
ALTER TABLE drawing_features ADD CONSTRAINT drawing_features_kind_chk CHECK (kind IN ('HOLE', 'SLOT', 'BEND', 'WELD', 'NOTCH', 'FISHTAIL'));
