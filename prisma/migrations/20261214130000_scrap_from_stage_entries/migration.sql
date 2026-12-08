-- Scrap auto from stage entries (backlog 3.5 + 3.4(d), Puja 08/09-12-2026). Additive and idempotent.
-- Every stage entry (production_entry.entry_id) writes a scrap_entries row (source STAGE_AUTO) with its stage, order · mark,
-- machine, who did it, input / output kg, rejected pcs + reason; cutting rows carry the bar card split (bars, offcut kg
-- back to stock, kerf / end loss) per order · mark of the card. Admin corrections (source ADMIN_CORRECTION) carry a reason.
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS production_entry_id INTEGER;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS stage TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS operation TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS order_id INTEGER;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS mark_no TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS machine_id INTEGER;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS done_by TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS input_kg NUMERIC(14,3);
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS output_kg NUMERIC(14,3);
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS rejected_pcs INTEGER;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS rejected_kg NUMERIC(14,3);
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS reason TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS bars_used NUMERIC(12,3);
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS offcut_kg NUMERIC(14,3);
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS end_loss_kg NUMERIC(14,3);
-- One save of the inline "+ Entry" (all marks of a bar card) = one group; group_bars_used = bars entered for the card.
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS entry_group TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS group_bars_used NUMERIC(12,3);
-- How the figure was made / "size missing – …" (never guessed).
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS basis TEXT;
ALTER TABLE scrap_entries ADD COLUMN IF NOT EXISTS size_missing BOOLEAN NOT NULL DEFAULT FALSE;

CREATE INDEX IF NOT EXISTS scrap_entries_production_entry_idx ON scrap_entries (production_entry_id);
CREATE INDEX IF NOT EXISTS scrap_entries_order_idx ON scrap_entries (order_id);
CREATE INDEX IF NOT EXISTS scrap_entries_card_idx ON scrap_entries (card_id);
