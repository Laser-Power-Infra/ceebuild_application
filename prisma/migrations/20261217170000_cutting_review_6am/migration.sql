-- Daily 6 am cutting-plan review (backlog 3.7, Puja 08-12-2026). Additive and idempotent.
-- (a) remnant fill of planned bars + free store offcuts, (b) drawing-tolerance fill (approved drawing only);
-- every proposal is an approval request for Puja (approval_requests type CUTTING_REVIEW / STOCK_ALLOCATION) – never
-- applied by the job. WhatsApp summary only with the job's auto_send ON (default OFF = "would send" logged).

-- 1. Drawing tolerance per order · mark, read from the mark's APPROVED drawing only (Puja 08-12-2026 4b): type % / mm,
--    plus / minus, drawing no. + rev, where it was read. No row / NONE / TO_CONFIRM = cut nominal, flagged.
CREATE TABLE IF NOT EXISTS mark_drawing_tolerances (
  id                 SERIAL PRIMARY KEY,
  order_id           INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mark_no            TEXT NOT NULL,
  -- PCT | MM
  tol_type           TEXT NOT NULL DEFAULT 'MM',
  plus_value         NUMERIC(10, 3) NOT NULL DEFAULT 0,
  minus_value        NUMERIC(10, 3) NOT NULL DEFAULT 0,
  drawing_no         TEXT NOT NULL,
  drawing_rev        TEXT,
  -- NOTE (general tolerance note) | DIMENSION (the dimension's own tolerance) | TITLE_BLOCK
  read_from          TEXT NOT NULL DEFAULT 'NOTE',
  -- FALSE = holes dimensioned from both ends / fit-up limits: never lengthened.
  applies_to_length  BOOLEAN NOT NULL DEFAULT TRUE,
  -- CONFIRMED (used) | TO_CONFIRM (low-confidence read – Satya / Puja confirm first) | NONE (drawing has no tolerance)
  status             TEXT NOT NULL DEFAULT 'TO_CONFIRM',
  -- MANUAL | AI
  source             TEXT NOT NULL DEFAULT 'MANUAL',
  confidence         NUMERIC(5, 2),
  note               TEXT,
  entered_by_name    TEXT,
  confirmed_by_name  TEXT,
  confirmed_at       TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS mark_drawing_tolerances_mark_uq ON mark_drawing_tolerances (order_id, upper(btrim(mark_no)));

-- 2. One row per review run (report = cards / bars before vs after, pieces added, tolerance per mark, offcuts, flags).
CREATE TABLE IF NOT EXISTS cutting_reviews (
  id                 SERIAL PRIMARY KEY,
  review_date        DATE NOT NULL,
  -- SCHEDULE | MANUAL
  trigger_kind       TEXT NOT NULL DEFAULT 'SCHEDULE',
  -- RUNNING | DONE
  status             TEXT NOT NULL DEFAULT 'RUNNING',
  cards              INT NOT NULL DEFAULT 0,
  bars               INT NOT NULL DEFAULT 0,
  bars_changed       INT NOT NULL DEFAULT 0,
  pieces_added       INT NOT NULL DEFAULT 0,
  kg_saved           NUMERIC(14, 3) NOT NULL DEFAULT 0,
  kg_tolerance       NUMERIC(14, 3) NOT NULL DEFAULT 0,
  kg_offcut          NUMERIC(14, 3) NOT NULL DEFAULT 0,
  requests           INT NOT NULL DEFAULT 0,
  missing_tolerance  INT NOT NULL DEFAULT 0,
  report             JSONB,
  summary_text       TEXT,
  -- WOULD_SEND | SENT | FAILED | NO_RECIPIENT
  wa_status          TEXT,
  wa_to              TEXT,
  wa_error           TEXT,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  finished_at        TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS cutting_reviews_date_idx ON cutting_reviews (review_date);

-- 3. Settings (Admin › Execution settings, group Production).
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('CUTTING_REVIEW_MAX_PCS_PER_BAR', '0', '6 am cutting review: most pieces on one bar after the remnant fill (0 = no limit)', 'Production', FALSE),
  ('CUTTING_REVIEW_STEP_MM', '1', '6 am cutting review: machine setting step (mm) the drawing tolerance is rounded DOWN to', 'Production', FALSE),
  ('CUTTING_REVIEW_HOLIDAYS', '', '6 am cutting review: company holidays (YYYY-MM-DD, comma separated) – no review, like Sundays', 'Production', FALSE),
  ('CUTTING_REVIEW_WA_FROM', '9674755238', '6 am cutting review: WhatsApp sending number – never a recipient ("never message yourself")', 'Production', FALSE)
ON CONFLICT (key) DO NOTHING;

-- 4. The daily job (Mon–Sat 06:00 IST; on / off and time on Admin › Scheduler). auto_send OFF = "would send" logged;
--    WhatsApp to Puja (add Satya's mobile on Admin › Scheduler).
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order, auto_send, whatsapp_to) VALUES
  ('cutting-review-6am', '6 am cutting review – remnant / offcut / drawing-tolerance fill (daily 06:00, Mon–Sat)', 'SCHEDULED', '0 6 * * 1-6', TRUE,
   'Reviews today''s cutting cards (draft dated today, released and not yet cut): open pieces of orders with manufacturing clearance into the remnants of planned bars and into free store offcuts, then the scrap remnant spread within the plus tolerance of each mark''s approved drawing. Every proposal is an approval request for Puja (never applied by the job). Summary on Home and on WhatsApp only with auto-send ON (default OFF = would send). Company holidays: exec_settings CUTTING_REVIEW_HOLIDAYS.',
   'WhatsApp (auto-send OFF)', 239, FALSE, '8820044755')
ON CONFLICT (job_key) DO NOTHING;
