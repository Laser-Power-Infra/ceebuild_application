-- Mark-level, stage-wise production priority (backlog 3.9, Puja 09-12-2026): the marks offered to the client in an
-- inspection call (e.g. Lanarsy PO 112, first offer) get priority 1, and a mark can be pushed at one stage only.
-- stage NULL = all stages; priority 1 = highest. Used before the order's own priority (production_priority) in the
-- daily plan / cutting optimizer, the Stage entry lists and the machine plan queue. Set by Admin on the order page
-- (logged in edit_logs). Additive and idempotent.

CREATE TABLE IF NOT EXISTS mark_stage_priority (
  id           SERIAL PRIMARY KEY,
  order_id     INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  -- trimmed, upper case
  mark_no      TEXT NOT NULL,
  -- CUTTING | PUNCHING | DRILLING | NOTCHING | BENDING | WELDING | THREADING | NUMBERING; NULL = all stages
  stage        TEXT,
  priority     INTEGER NOT NULL CHECK (priority >= 1),
  reason       TEXT,
  set_by_name  TEXT,
  set_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
-- One row per order + mark + stage (NULL stage counted once).
CREATE UNIQUE INDEX IF NOT EXISTS mark_stage_priority_uq ON mark_stage_priority (order_id, mark_no, (coalesce(stage, '')));
CREATE INDEX IF NOT EXISTS mark_stage_priority_order ON mark_stage_priority (order_id);
