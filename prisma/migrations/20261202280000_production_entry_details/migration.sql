-- Production Entry details (Puja build guide 01-12-2026, messages 3-4): date + shift, operator, photo,
-- material source, order / manual mark ("Other / Manual – to be mapped") and mapping, Satya's card
-- validation before release (Admin override logged on the plan).

ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS entry_date date;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS shift text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS operator_name text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS photo_key text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS photo_name text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS material_source text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS order_id integer;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS manual_mark_no text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS map_status text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS mapped_bom_line_id integer;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS mapped_by text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS mapped_at timestamptz;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS map_note text;
ALTER TABLE production_entry ADD COLUMN IF NOT EXISTS split_group text;

CREATE INDEX IF NOT EXISTS production_entry_date_idx ON production_entry (entry_date);
CREATE INDEX IF NOT EXISTS production_entry_order_idx ON production_entry (order_id);
CREATE INDEX IF NOT EXISTS production_entry_map_status_idx ON production_entry (map_status);

-- Backfill of the new columns of existing rows (date = IST day of the server time, order = card line's order).
UPDATE production_entry SET entry_date = (entered_at + interval '330 minutes')::date WHERE entry_date IS NULL;
UPDATE production_entry e SET order_id = l.order_id FROM production_card_line l WHERE e.order_id IS NULL AND e.card_line_id = l.card_line_id;

ALTER TABLE production_card ADD COLUMN IF NOT EXISTS validated_by text;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS validated_by_id integer;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS validated_at timestamptz;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS validation_note text;

ALTER TABLE daily_plan ADD COLUMN IF NOT EXISTS validation_override_by text;
ALTER TABLE daily_plan ADD COLUMN IF NOT EXISTS validation_override_at timestamptz;
ALTER TABLE daily_plan ADD COLUMN IF NOT EXISTS validation_override_reason text
