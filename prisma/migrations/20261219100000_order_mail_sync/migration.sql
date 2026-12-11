-- Mail -> order -> BOM / drawing sync (rule 232, Puja 11-12-2026 "Mail → order → BOM/drawing sync is not working").
-- Additive and idempotent (can be applied from Admin > Maintenance). Before it is applied the app still maps threads
-- that name a PO / MC / docket no. (auto-links), records the n8n run times and shows "Mail job not run"; the
-- "Mails to confirm" list, the attachment filing and the BOM revision check wait for these tables (read by raw SQL,
-- guarded with to_regclass – never a broken page).
--
--  order_mail_candidates  a mail thread that may belong to an order but not clearly (several orders / words only):
--                         status PENDING | CONFIRMED (linked by a person) | NOT_ORDER (never raised again);
--                         candidates = [{orderId, poNumber, score, strong, reasons}] as scored (src/lib/orders/mailSync.ts).
--  order_mail_files       every attachment of an order's linked thread, classified by rules (AI only when the rules
--                         cannot decide, cached per file hash in acc_ai_cache) and filed on the order's documents:
--                         kind PO | MC | APPROVED_DRAWING | DRAWING | GTP | BOM | OTHER | SKIP;
--                         status FILED | DUPLICATE (same file hash / same drawing no. + rev already on the order) |
--                         SKIPPED | FAILED (download / store failed – retried on the next run).
--  bom_revision_checks    a newer approved drawing of an order whose BOM is ✓ Correct, compared mark by mark with
--                         that BOM: COMPARE_PENDING (no captured line list yet – "compare pending – capture needed") |
--                         SAME | DIFFERS (approval request BOM_REVISION to Puja) | APPROVED (BOM Rev n+1 made) |
--                         REJECTED (remark, nothing changed) | SUPERSEDED (a newer check of the same drawing).
--  order_mail_threads.files_checked_at  when the thread's attachments were last filed (a newer mail re-reads it).
CREATE TABLE IF NOT EXISTS order_mail_candidates (
  id               serial PRIMARY KEY,
  thread_id        text NOT NULL,
  subject          text,
  sender           text,
  participants     text,
  first_date       timestamptz,
  last_date        timestamptz,
  msg_count        int,
  file_names       text,
  candidates       jsonb NOT NULL DEFAULT '[]'::jsonb,
  why              text,
  status           text NOT NULL DEFAULT 'PENDING',
  order_id         int REFERENCES orders(id) ON DELETE SET NULL,
  decided_by_name  text,
  decided_at       timestamptz,
  decision_note    text,
  source           text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_mail_candidates_status_chk CHECK (status IN ('PENDING', 'CONFIRMED', 'NOT_ORDER'))
);
CREATE UNIQUE INDEX IF NOT EXISTS order_mail_candidates_thread_key ON order_mail_candidates (thread_id);
CREATE INDEX IF NOT EXISTS order_mail_candidates_status_idx ON order_mail_candidates (status);

CREATE TABLE IF NOT EXISTS order_mail_files (
  id                   serial PRIMARY KEY,
  order_id             int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  thread_id            text NOT NULL,
  file_name            text NOT NULL,
  drive_id             text,
  link                 text,
  kind                 text NOT NULL,
  basis                text,
  file_hash            text,
  order_document_id    int,
  drawing_file_id      int,
  approved_drawing_id  int,
  status               text NOT NULL DEFAULT 'FILED',
  note                 text,
  mail_date            timestamptz,
  sender               text,
  created_by_name      text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_mail_files_status_chk CHECK (status IN ('FILED', 'DUPLICATE', 'SKIPPED', 'FAILED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS order_mail_files_key ON order_mail_files (order_id, thread_id, file_name);
CREATE INDEX IF NOT EXISTS order_mail_files_hash_idx ON order_mail_files (file_hash);

CREATE TABLE IF NOT EXISTS bom_revision_checks (
  id                   serial PRIMARY KEY,
  order_id             int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  drawing_file_id      int NOT NULL,
  order_document_id    int,
  approved_drawing_id  int,
  drawing_no           text,
  revision             text,
  bom_upload_id        int NOT NULL,
  status               text NOT NULL,
  compare_source       text,
  diffs                jsonb NOT NULL DEFAULT '[]'::jsonb,
  compared             int,
  approval_request_id  int,
  new_bom_upload_id    int,
  result               text,
  thread_id            text,
  mail_date            timestamptz,
  sender               text,
  decided_by_name      text,
  decided_at           timestamptz,
  remark               text,
  created_by_name      text,
  created_at           timestamptz NOT NULL DEFAULT now(),
  updated_at           timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT bom_revision_checks_status_chk CHECK (status IN ('COMPARE_PENDING', 'SAME', 'DIFFERS', 'APPROVED', 'REJECTED', 'SUPERSEDED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS bom_revision_checks_key ON bom_revision_checks (order_id, drawing_file_id, bom_upload_id);
CREATE INDEX IF NOT EXISTS bom_revision_checks_open_idx ON bom_revision_checks (order_id) WHERE status IN ('COMPARE_PENDING', 'DIFFERS');

ALTER TABLE order_mail_threads ADD COLUMN IF NOT EXISTS files_checked_at timestamptz;

-- Settings (exec_settings, Admin › Settings; the app uses the same defaults before this runs).
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('ORDER_MAILS_PER_RUN', '10', 'Order mail check: orders read per n8n run (used when the n8n node asks for fewer; most 25)', 'Mail', FALSE),
  ('MAIL_JOB_STALE_HOURS', '2', 'Order mails: red "Mail job not run for N h" when the order-mail check / thread mapping last ran longer ago than this (hours)', 'Mail', FALSE),
  ('MAIL_MATCH_AUTO_SCORE', '60', 'Mail → order: lowest score of an automatic link (needs a PO / MC / docket no. of that order alone)', 'Mail', FALSE),
  ('MAIL_MATCH_MARGIN', '25', 'Mail → order: the auto-linked order must lead the next order by this many points, else "Mails to confirm"', 'Mail', FALSE),
  ('MAIL_MATCH_MIN_SCORE', '20', 'Mail → order: lowest score listed in "Mails to confirm" (words only)', 'Mail', FALSE),
  ('MAIL_MATCH_DAYS', '3', 'Mail → order: days of mail the app job (order-mail-sync) reads from the mail archive each run', 'Mail', FALSE),
  ('ORDER_MAIL_FILE_AI_MAX', '5', 'Order mail attachments: AI readings per run for files the rules cannot classify (0 = rules only)', 'Mail', FALSE),
  ('BOM_REV_LENGTH_TOL_MM', '2', 'Newer approved drawing vs ✓ Correct BOM: length difference allowed (mm) before it is a BOM revision', 'Mail', FALSE)
ON CONFLICT (key) DO NOTHING;

-- Run times: the n8n thread mapping as an external job row (the app writes last_run_at when n8n calls), and the app's
-- own sync job (reads the mail archive through the email portal, maps threads, files attachments, re-checks pending
-- BOM compares). Insert only.
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('order-mail-threads', 'Order mail threads (n8n mapping)', 'EXTERNAL', NULL, FALSE,
   'GET / POST /api/n8n/order-mail-threads every 30 min (n8n workflow "Ceebuild – order mail threads"). The app records each call.', 'n8n', 521),
  ('order-mail-sync', 'Order mails → orders, attachments, BOM revision check', 'SCHEDULED', '*/30 * * * *', TRUE,
   'Maps recent archive threads to orders (one clear order = linked, else Mails to confirm), files the attachments of linked threads on the order documents (approved drawings to the library), compares newer approved drawings with the ✓ Correct BOM.',
   'App only', 246)
ON CONFLICT (job_key) DO NOTHING;
