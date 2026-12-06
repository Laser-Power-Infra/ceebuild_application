-- PO lifecycle checks (Puja 06-12-2026): rejected / cancelled PO mails, draft PO copies, the same PO received
-- again (revision) and another PO for the same party + project within 60 days. A check only waits for Puja;
-- the order is cancelled / superseded when she confirms. Additive only.
CREATE TABLE IF NOT EXISTS order_status_watch (
  id               SERIAL PRIMARY KEY,
  -- CANCEL_MAIL | DRAFT_PO | REVISION | SAME_PROJECT
  kind             TEXT NOT NULL,
  -- The order the check is about (the earlier one for REVISION / SAME_PROJECT).
  order_id         INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  -- The later order (SAME_PROJECT) or the order booked from the revision.
  related_order_id INTEGER REFERENCES orders(id) ON DELETE SET NULL,
  intake_id        INTEGER,
  thread_id        TEXT,
  signal           TEXT,
  phrase           TEXT,
  evidence         TEXT,
  -- OPEN | DONE | DISMISSED
  status           TEXT NOT NULL DEFAULT 'OPEN',
  decision         TEXT,
  remark           TEXT,
  decided_by_name  TEXT,
  decided_at       TIMESTAMP(3),
  created_at       TIMESTAMP(3) NOT NULL DEFAULT now()
);
-- One check per (kind, order, related order, intake, thread): a dismissed check is never raised again.
CREATE UNIQUE INDEX IF NOT EXISTS order_status_watch_key
  ON order_status_watch (kind, coalesce(order_id, 0), coalesce(related_order_id, 0), coalesce(intake_id, 0), coalesce(thread_id, ''));
CREATE INDEX IF NOT EXISTS order_status_watch_open ON order_status_watch (status, order_id);

-- Window for the same party + project check (Planning Settings; read with a fallback of 60 days).
ALTER TABLE plan_settings ADD COLUMN IF NOT EXISTS po_same_project_days INTEGER NOT NULL DEFAULT 60;
