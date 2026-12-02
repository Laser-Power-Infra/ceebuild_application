-- M14 gaps (Puja build guide 01-12-2026): per-mark process route edit, order production priority,
-- card line priority, priority slack setting. Additive only.

CREATE TABLE IF NOT EXISTS mark_route_override (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL,
  mark_no TEXT NOT NULL,
  route TEXT[] NOT NULL,
  reason TEXT,
  set_by TEXT,
  set_by_id INT,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mark_route_override_order_mark_key ON mark_route_override (order_id, mark_no);

CREATE TABLE IF NOT EXISTS production_priority (
  order_id INT PRIMARY KEY,
  priority TEXT NOT NULL,
  reason TEXT,
  set_by TEXT,
  set_by_id INT,
  set_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE production_card_line ADD COLUMN IF NOT EXISTS priority TEXT;
ALTER TABLE cockpit_settings ADD COLUMN IF NOT EXISTS priority_low_slack_days INT NOT NULL DEFAULT 30;
