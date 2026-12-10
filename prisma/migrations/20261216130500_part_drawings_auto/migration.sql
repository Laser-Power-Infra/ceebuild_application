-- Backlog 1.9 (Puja 08/09-12-2026): "Part drawings auto-generated once RM is indented and received (manual button
-- stays)". Additive and idempotent (can be applied from Admin › Maintenance). Before it is applied the triggers still
-- generate the drawings; only the status line ("Auto part drawings: last run …") and the daily safety net wait.

-- 1. Last automatic run per order (status line on the order's Drawings & mapping tab).
CREATE TABLE IF NOT EXISTS order_auto_part_drawings (
  order_id        INTEGER PRIMARY KEY,
  last_run_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_trigger    TEXT,
  in_scope        BOOLEAN NOT NULL DEFAULT FALSE,
  scope_why       TEXT,
  generated_last  INTEGER NOT NULL DEFAULT 0,
  generated_total INTEGER NOT NULL DEFAULT 0,
  generated_marks JSONB,
  assembly_last   INTEGER NOT NULL DEFAULT 0,
  cannot_count    INTEGER NOT NULL DEFAULT 0,
  cannot_text     TEXT,
  cannot_marks    JSONB,
  waits_count     INTEGER NOT NULL DEFAULT 0,
  to_validate     INTEGER NOT NULL DEFAULT 0,
  task_id         INTEGER,
  note            TEXT,
  error           TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- 2. Daily safety net.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('part-drawings-auto', 'Automatic part drawings (daily 06:50)', 'SCHEDULED', '50 6 * * *', TRUE,
   'Every live order with RM ordered (issued indent / PO on an indent line), RM received and allocated, or stock allocated / reserved: the missing item-wise assembly drawings where views are tagged on the approved sheets, then the missing part drawings (one per mark; assembly-drawing approval gate kept; a mark with a current drawing never drawn again; section / cut length / hole pattern missing = "cannot generate", never guessed, no standard holes assumed) and the one "Validate part drawings of <PO>" task for Satya. Same run as the triggers (indent issued, PO placed, lot allocated, stock allocated, BOM confirmed). No AI. Logged in edit_logs (system:auto-part-drawings).',
   'App only', 237)
ON CONFLICT (job_key) DO NOTHING;
