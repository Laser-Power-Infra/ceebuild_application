-- Approved drawing on every part drawing / production card (Puja 01-12-2026, message 7).
-- Admin override to release a production card whose item has no approved drawing (who, when, reason).
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS drawing_override_by TEXT;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS drawing_override_at TIMESTAMPTZ;
ALTER TABLE production_card ADD COLUMN IF NOT EXISTS drawing_override_reason TEXT;

-- First-off sample gate for forming items, per order + mark.
CREATE TABLE IF NOT EXISTS mark_first_off (
  id SERIAL PRIMARY KEY,
  order_id INTEGER NOT NULL,
  mark_no TEXT NOT NULL,
  needs_forming BOOLEAN,
  verified_blank_mm INTEGER,
  bom_length_mm INTEGER,
  sample_by TEXT,
  sample_at TIMESTAMPTZ,
  remarks TEXT,
  updated_by TEXT,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mark_first_off_order_mark_key ON mark_first_off (order_id, mark_no);
