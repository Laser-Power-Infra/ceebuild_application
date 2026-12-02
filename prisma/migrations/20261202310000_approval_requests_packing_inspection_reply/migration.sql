-- M14 (Puja 28-11 / 01-12-2026): Production approval requests, packing / weight lists, n8n inspection reply.

CREATE TABLE IF NOT EXISTS approval_requests (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,
  order_id INT NULL REFERENCES orders(id) ON DELETE SET NULL,
  ref_table TEXT NULL,
  ref_id INT NULL,
  summary TEXT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  reason TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'PENDING',
  requested_by_id INT NULL,
  requested_by_name TEXT NULL,
  requested_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  decided_by_id INT NULL,
  decided_by_name TEXT NULL,
  decided_at TIMESTAMP(3) NULL,
  remark TEXT NULL,
  result TEXT NULL
);
CREATE INDEX IF NOT EXISTS approval_requests_status_idx ON approval_requests(status);
CREATE INDEX IF NOT EXISTS approval_requests_order_idx ON approval_requests(order_id);

CREATE TABLE IF NOT EXISTS packing_lists (
  id SERIAL PRIMARY KEY,
  list_no TEXT NOT NULL UNIQUE,
  order_id INT NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  source_type TEXT NOT NULL,
  call_id INT NULL REFERENCES inspection_calls(id) ON DELETE SET NULL,
  di_id INT NULL REFERENCES dispatch_instructions(id) ON DELETE SET NULL,
  dispatch_id INT NULL REFERENCES dispatches(id) ON DELETE SET NULL,
  list_date DATE NOT NULL DEFAULT CURRENT_DATE,
  zinc_pct DECIMAL(8,3) NULL,
  remarks TEXT NULL,
  status TEXT NOT NULL DEFAULT 'DRAFT',
  created_by_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS packing_lists_order_idx ON packing_lists(order_id);
CREATE INDEX IF NOT EXISTS packing_lists_call_idx ON packing_lists(call_id);

CREATE TABLE IF NOT EXISTS packing_list_lines (
  id SERIAL PRIMARY KEY,
  packing_list_id INT NOT NULL REFERENCES packing_lists(id) ON DELETE CASCADE,
  sl_no INT NOT NULL DEFAULT 0,
  part_no TEXT NULL,
  mark_no TEXT NOT NULL,
  drawing_no TEXT NULL,
  section TEXT NULL,
  length_mm INT NULL,
  pieces INT NOT NULL DEFAULT 0,
  unit_wt_kg DECIMAL(14,3) NULL,
  black_kg DECIMAL(16,3) NULL,
  galv_kg DECIMAL(16,3) NULL,
  bundle_no TEXT NULL
);
CREATE INDEX IF NOT EXISTS packing_list_lines_list_idx ON packing_list_lines(packing_list_id);

ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS micc_file_key TEXT NULL;
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS micc_file_name TEXT NULL;
ALTER TABLE inspection_calls ADD COLUMN IF NOT EXISTS mail_thread_id TEXT NULL;

CREATE TABLE IF NOT EXISTS inspection_reply_log (
  id SERIAL PRIMARY KEY,
  request_key TEXT NOT NULL,
  call_id INT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  outcome TEXT NOT NULL,
  result JSONB NULL,
  created_at TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS inspection_reply_log_key_idx ON inspection_reply_log(request_key);
