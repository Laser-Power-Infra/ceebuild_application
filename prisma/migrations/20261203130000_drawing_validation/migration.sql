-- Drawing validation (spec section 2, 02-12-2026 r2): generated GA / part drawings are internal production
-- drawings. Satya validates each one side by side with the client-approved sheet; no production card for a
-- mark until its drawing is validated (Admin override logged). Route A (internal change -> next revision)
-- and Route B (client query -> Puja approves -> draft on the order mail thread -> reply mapped -> revision).
-- Additive only.

CREATE TABLE IF NOT EXISTS drawing_validation_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  note TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO drawing_validation_settings (key, value, note) VALUES
  ('GATE_FROM_DATE', '2026-12-03', 'Orders created on / after this date need every mark''s drawing validated by Satya before a production card'),
  ('LENGTH_TOL_MM', '0', 'Route A: a length within this many mm of the approved drawing''s length is not a change to the approved drawing'),
  ('QUERY_AUTO_SEND', 'false', 'Route B client query: false = draft on the order mail thread only (never mailed)'),
  ('AI_INTERPRET', 'true', 'Use AI (one call, cached) to read a free-text modification comment / consolidate queries / map a client reply')
ON CONFLICT (key) DO NOTHING;

-- One row per validation unit and drawing revision: a PART unit = order + mark; a GA unit = order + GA item key.
CREATE TABLE IF NOT EXISTS drawing_validations (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL,
  unit_kind TEXT NOT NULL,             -- PART | GA
  mark_no TEXT NULL,                   -- PART: upper-case mark
  item_key TEXT NULL,                  -- GA: drawing_files.item_key
  drawing_ref TEXT NOT NULL,           -- DF:<drawing_files id> | GD:<generated_drawings id>
  drawing_no TEXT NULL,
  revision TEXT NULL,
  approved_drawing_no TEXT NULL,
  approved_file_id INT NULL,
  -- PENDING | VALIDATED | CHANGE_REQUESTED | CLARIFICATION_AWAITED | SUPERSEDED
  status TEXT NOT NULL DEFAULT 'PENDING',
  data JSONB NULL,                     -- drawing data validated: section, lengthMm, holes, bends
  remarks TEXT NULL,
  validated_by_id INT NULL,
  validated_by_name TEXT NULL,
  validated_at TIMESTAMPTZ(6) NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS drawing_validations_order_idx ON drawing_validations (order_id, unit_kind, mark_no);
CREATE INDEX IF NOT EXISTS drawing_validations_ref_idx ON drawing_validations (drawing_ref);

-- A modification asked on a drawing: Route A (internal) or Route B (client).
CREATE TABLE IF NOT EXISTS drawing_change_requests (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL,
  mark_no TEXT NOT NULL,
  validation_id INT NULL,
  comment TEXT NOT NULL,
  route TEXT NOT NULL,                 -- A | B
  route_reasons JSONB NULL,            -- why B (fields fixed by the approved drawing)
  interpreted_by TEXT NOT NULL,        -- FORM | AI | CLIENT_REPLY
  ai_cache_id INT NULL,
  before_data JSONB NOT NULL,
  after_data JSONB NOT NULL,
  diff JSONB NOT NULL,
  checks JSONB NULL,
  -- PROPOSED | CONFIRMED | REJECTED | ROUTE_B_OPEN | IN_QUERY | CLARIFICATION_AWAITED | RESOLVED | CANCELLED
  status TEXT NOT NULL DEFAULT 'PROPOSED',
  query_id INT NULL,
  client_answer TEXT NULL,
  new_drawing_file_id INT NULL,
  new_revision TEXT NULL,
  created_by_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS drawing_change_requests_order_idx ON drawing_change_requests (order_id, mark_no);
CREATE INDEX IF NOT EXISTS drawing_change_requests_status_idx ON drawing_change_requests (status);

-- Route B letter to the client (one letter consolidates the open queries of an order).
CREATE TABLE IF NOT EXISTS drawing_client_queries (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL,
  request_ids INT[] NOT NULL DEFAULT '{}',
  subject TEXT NOT NULL,
  body TEXT NOT NULL,
  ai_used BOOLEAN NOT NULL DEFAULT false,
  -- DRAFT | PENDING_APPROVAL | REJECTED | DRAFT_ON_THREAD | SENT | REPLIED | RESOLVED
  status TEXT NOT NULL DEFAULT 'DRAFT',
  approval_item_id INT NULL,
  approved_by_name TEXT NULL,
  approved_at TIMESTAMPTZ(6) NULL,
  approval_remark TEXT NULL,
  mail_thread_id INT NULL,             -- order_mail_threads.id the draft is on
  send_result TEXT NULL,               -- WOULD_SEND (auto-send off) | NO_THREAD
  reply_text TEXT NULL,
  reply_at TIMESTAMPTZ(6) NULL,
  reply_mapping JSONB NULL,            -- AI suggestion per request (a person confirms)
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS drawing_client_queries_order_idx ON drawing_client_queries (order_id, status);

-- AI answers kept by input hash: the same comment / query set / reply is never sent twice.
CREATE TABLE IF NOT EXISTS drawing_ai_cache (
  id SERIAL PRIMARY KEY,
  purpose TEXT NOT NULL,               -- INTERPRET | CONSOLIDATE | MAP_REPLY
  input_hash TEXT NOT NULL UNIQUE,
  output JSONB NOT NULL,
  model TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- Admin override of the "drawing not validated" production gate for one mark (reason, who, when).
CREATE TABLE IF NOT EXISTS drawing_gate_overrides (
  id SERIAL PRIMARY KEY,
  order_id INT NOT NULL,
  mark_no TEXT NOT NULL,
  reason TEXT NOT NULL,
  by_id INT NULL,
  by_name TEXT NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS drawing_gate_overrides_idx ON drawing_gate_overrides (order_id, mark_no);
