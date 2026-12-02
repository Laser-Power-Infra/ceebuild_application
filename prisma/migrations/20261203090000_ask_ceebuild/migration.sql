-- "Ask Ceebuild" in-app assistant + developer feedback (spec 7D, agreed 02-12-2026).
-- Two modes: GUIDED (all users, no AI: role quick questions answered by fixed DB queries, keyword search over
-- that role's questions / guides / FAQ, "Ask admin" queue) and AI (Admin users, or a named user switched on by
-- Admin; Claude API, monthly company cap, spend ledger, 80 % alert). Developer feedback: report -> admin queue
-- -> Minmoy's backlog -> release notes, user notified in-app at each step. Additive only.

-- Settings (key / value). Business numbers live here, never in code.
CREATE TABLE IF NOT EXISTS assistant_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  note TEXT NULL,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO assistant_settings (key, value, note) VALUES
  ('AI_MODEL', 'claude-sonnet-5-5', 'Claude model id used in AI mode'),
  ('AI_MONTHLY_CAP_USD', '50', 'PENDING INPUT (Puja): monthly company cap for the Claude API in USD'),
  ('AI_ALERT_PCT', '80', 'Alert to Admin (Puja) when the month''s spend reaches this % of the cap'),
  ('AI_INPUT_USD_PER_MTOK', '2', 'Price per million input tokens of AI_MODEL (Sonnet 5.5 list price)'),
  ('AI_OUTPUT_USD_PER_MTOK', '10', 'Price per million output tokens of AI_MODEL (Sonnet 5.5 list price)'),
  ('AI_MAX_TOOL_TURNS', '6', 'Most model calls for one AI answer (tool-use loop)'),
  ('AI_MAX_TOKENS', '4000', 'max_tokens per AI call'),
  ('FAQ_SUGGEST_MIN', '3', 'An Ask-admin question asked this many times is suggested as FAQ'),
  ('FEEDBACK_DUP_THRESHOLD', '0.45', 'Text similarity (0-1) from which a feedback item is flagged as possible duplicate'),
  ('GUIDED_ROW_LIMIT', '20', 'Rows shown in a guided answer'),
  ('UPLOAD_MAX_MB', '10', 'Largest file attached to an assistant conversation')
ON CONFLICT (key) DO NOTHING;

-- Per-user assistant profile: department (which quick questions) and AI access switched on by Admin.
CREATE TABLE IF NOT EXISTS assistant_user_profiles (
  user_id INT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  dept TEXT NULL,               -- PRODUCTION | ACCOUNTS | PURCHASE | OFFICE | ADMIN (null = from role)
  ai_enabled BOOLEAN NOT NULL DEFAULT false,
  updated_by_name TEXT NULL,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS assistant_conversations (
  id SERIAL PRIMARY KEY,
  user_id INT NULL,
  user_name TEXT NULL,
  role TEXT NULL,
  dept TEXT NULL,
  page TEXT NULL,
  ai_mode BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_conversations_user_idx ON assistant_conversations(user_id, created_at DESC);

-- Q&A log (usage report, weekly unanswered list).
CREATE TABLE IF NOT EXISTS assistant_messages (
  id SERIAL PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  sender TEXT NOT NULL,          -- USER | ASSISTANT
  mode TEXT NOT NULL,            -- GUIDED | AI | SEARCH | SYSTEM
  question_key TEXT NULL,
  text TEXT NOT NULL,
  answer_json JSONB NULL,        -- table / sources of a guided or AI answer
  sources JSONB NOT NULL DEFAULT '[]'::jsonb,
  data_time TIMESTAMPTZ(6) NULL,
  answered BOOLEAN NOT NULL DEFAULT true,
  selection JSONB NULL,          -- "Ask about this" context (text, page, title)
  page TEXT NULL,
  lang TEXT NULL,
  input_tokens INT NULL,
  output_tokens INT NULL,
  user_id INT NULL,
  dept TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_messages_conv_idx ON assistant_messages(conversation_id, id);
CREATE INDEX IF NOT EXISTS assistant_messages_created_idx ON assistant_messages(created_at);

-- Files attached to a conversation; stored against a record only after the user confirms.
CREATE TABLE IF NOT EXISTS assistant_attachments (
  id SERIAL PRIMARY KEY,
  conversation_id INT NOT NULL REFERENCES assistant_conversations(id) ON DELETE CASCADE,
  file_name TEXT NOT NULL,
  content_type TEXT NULL,
  size_bytes INT NULL,
  s3_key TEXT NULL,
  status TEXT NOT NULL DEFAULT 'ATTACHED',   -- ATTACHED | STORED | DISCARDED
  record_table TEXT NULL,
  record_id INT NULL,
  record_doc_id INT NULL,                    -- order_documents.id when stored on an order
  uploaded_by_id INT NULL,
  uploaded_by_name TEXT NULL,
  confirmed_by_name TEXT NULL,
  confirmed_at TIMESTAMPTZ(6) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_attachments_conv_idx ON assistant_attachments(conversation_id);

-- "Ask admin": questions guided mode could not answer.
CREATE TABLE IF NOT EXISTS assistant_admin_queue (
  id SERIAL PRIMARY KEY,
  user_id INT NULL,
  user_name TEXT NULL,
  role TEXT NULL,
  dept TEXT NULL,
  question TEXT NOT NULL,
  page TEXT NULL,
  selection JSONB NULL,
  status TEXT NOT NULL DEFAULT 'OPEN',       -- OPEN | ANSWERED | FAQ | CLOSED
  answer TEXT NULL,
  answered_by_name TEXT NULL,
  answered_at TIMESTAMPTZ(6) NULL,
  faq_id INT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS assistant_admin_queue_status_idx ON assistant_admin_queue(status);

-- FAQ made from frequent Ask-admin questions (answered in guided mode, per department or ALL).
CREATE TABLE IF NOT EXISTS assistant_faq (
  id SERIAL PRIMARY KEY,
  dept TEXT NOT NULL DEFAULT 'ALL',
  question TEXT NOT NULL,
  keywords TEXT NULL,
  answer TEXT NOT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  from_queue_id INT NULL,
  created_by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);

-- How-to guides / SOP sections (keyword search in guided mode; also indexed into doc_chunks).
CREATE TABLE IF NOT EXISTS assistant_guides (
  id SERIAL PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  dept TEXT NOT NULL DEFAULT 'ALL',
  title TEXT NOT NULL,
  section TEXT NULL,
  keywords TEXT NULL,
  body TEXT NOT NULL,
  link TEXT NULL,
  active BOOLEAN NOT NULL DEFAULT true,
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
INSERT INTO assistant_guides (slug, dept, title, section, keywords, body, link) VALUES
  ('production-entry', 'PRODUCTION', 'How to enter daily production', 'Factory › Entry',
   'production entry daily entry pieces machine cut length shift operator photo',
   E'1. Open Factory › Production Entry (or scan the QR on the card line).\n2. Pick the machine, section and cut length; the card line is found for you.\n3. Type the pieces made, the date (today by default, back-entry allowed, never future), shift and operator.\n4. Save. Add a photo with "+ photo" if needed.\nWork not on a card: use "Other / Manual – to be mapped".',
   '/production/daily'),
  ('daily-plan-validate', 'PRODUCTION', 'How to validate and release the daily plan', 'Factory › Plan',
   'daily plan validate release card satya',
   E'1. Open Factory › Daily Plan and pick the draft plan.\n2. Check each production card (bars, cut lengths, marks) and press "Validate (Satya)".\n3. When every card is validated the plan can be released. An Admin release without validation needs a reason.',
   '/production/plan'),
  ('rm-receipt', 'PURCHASE', 'How to enter an RM receipt', 'Factory › Material',
   'rm receipt lots section length bars inward reject',
   E'1. Open Factory › RM Receipt.\n2. Choose the order / indent and enter the lots: section, length, number of bars.\n3. The app maps the lots to the required pieces. Rejection is per size lot in total, never single bars.\n4. Bundling / spacer answers "No" become vendor notice items.',
   '/planning/receipt'),
  ('indent-ordered-to', 'PURCHASE', 'How to record "Ordered to" on an indent line', 'Orders › RM Indent',
   'indent ordered to supplier po rate aanchal avirup',
   E'1. Open Orders › RM Indent and the issued indent.\n2. On each line set "Ordered to" (supplier, stock, quote awaited, local purchase), order ref, date and rate.\n3. Sections Aanchal has quoted go to Aanchal; others are local purchase through Avirup.',
   '/planning/indent'),
  ('invoice-entry', 'ACCOUNTS', 'How to add an invoice and a collection', 'Orders › Billing & Collection',
   'invoice billing collection receipt due date payment',
   E'1. Open Orders › Billing & Collection.\n2. Add the invoice against the order (and dispatch). An order with a QAP needs 7.1 released and the DCC on file first.\n3. Record each collection against the invoice with mode and reference.',
   '/billing'),
  ('approval-request', 'ALL', 'How to ask Admin for an approval', 'Factory › Plan',
   'approval request admin lot reject not to be cut replan cancel',
   E'Lot reject / accept above 2 %, "Not to be cut" bars, re-plan, section substitution, cancellation / qty cut and Planning Settings changes are approved by Admin.\nUse the "Request approval" buttons on those screens; Admin approves or rejects with a remark on Approval Requests.',
   '/production/approval-requests'),
  ('ask-ceebuild', 'ALL', 'How to use Ask Ceebuild', 'Assistant',
   'assistant help how to use ask admin voice read aloud feedback bug',
   E'Press the chat button (bottom right) on any page.\n• Tap a quick question, or type / speak a few words – the assistant finds the matching question or guide for your role.\n• Hover any panel or row and press "?" to ask about it.\n• No answer? Press "Ask admin".\n• Found a bug or want a change? Use "Report / suggest".',
   NULL)
ON CONFLICT (slug) DO NOTHING;

-- Indexed document text for retrieval (Postgres full-text search). Filled by scripts/index_assistant_docs.ts.
CREATE TABLE IF NOT EXISTS doc_chunks (
  id SERIAL PRIMARY KEY,
  source_type TEXT NOT NULL,       -- GUIDE | SOP | QAP | PO | DRAWING | MANUAL | STANDARD | MAIL | OTHER
  source_ref TEXT NOT NULL,
  title TEXT NULL,
  link TEXT NULL,
  chunk_no INT NOT NULL DEFAULT 0,
  body TEXT NOT NULL,
  dept_scope TEXT[] NOT NULL DEFAULT ARRAY['ALL']::TEXT[],
  has_money BOOLEAN NOT NULL DEFAULT false,
  doc_date TIMESTAMPTZ(6) NULL,
  tsv tsvector GENERATED ALWAYS AS (to_tsvector('simple', coalesce(title, '') || ' ' || body)) STORED,
  indexed_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS doc_chunks_ref_idx ON doc_chunks(source_type, source_ref, chunk_no);
CREATE INDEX IF NOT EXISTS doc_chunks_tsv_idx ON doc_chunks USING GIN (tsv);

-- Claude API spend ledger (one row per model call) and the once-a-month alert marker.
CREATE TABLE IF NOT EXISTS assistant_spend_ledger (
  id SERIAL PRIMARY KEY,
  month TEXT NOT NULL,             -- YYYY-MM (IST)
  user_id INT NULL,
  user_name TEXT NULL,
  conversation_id INT NULL,
  model TEXT NOT NULL,
  input_tokens INT NOT NULL DEFAULT 0,
  output_tokens INT NOT NULL DEFAULT 0,
  cost_usd DECIMAL(12,6) NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS assistant_spend_ledger_month_idx ON assistant_spend_ledger(month);
CREATE TABLE IF NOT EXISTS ai_spend_alerts (
  id SERIAL PRIMARY KEY,
  month TEXT NOT NULL,
  threshold_pct INT NOT NULL,
  spend_usd DECIMAL(12,4) NOT NULL,
  cap_usd DECIMAL(12,4) NOT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  UNIQUE (month, threshold_pct)
);

-- Developer feedback: bug / change / new feature -> admin approval -> backlog -> release.
CREATE TABLE IF NOT EXISTS feedback_items (
  id SERIAL PRIMARY KEY,
  type TEXT NOT NULL,              -- BUG | CHANGE | FEATURE
  title TEXT NOT NULL,
  page TEXT NULL,
  module TEXT NULL,
  steps TEXT NULL,
  expected TEXT NULL,
  actual TEXT NULL,
  description TEXT NULL,
  screenshot_key TEXT NULL,
  screenshot_name TEXT NULL,
  user_id INT NULL,
  user_name TEXT NULL,
  role TEXT NULL,
  dept TEXT NULL,
  "similar" JSONB NOT NULL DEFAULT '[]'::jsonb,   -- [{id, score, title}] possible duplicates at submit
  duplicate_of_id INT NULL,
  proposed_priority TEXT NULL,      -- HIGH | MEDIUM | LOW (rule)
  priority TEXT NULL,               -- set by Admin on approval
  target_date DATE NULL,
  status TEXT NOT NULL DEFAULT 'SUBMITTED',
  -- SUBMITTED | NEEDS_DETAIL | REJECTED | MERGED | ACCEPTED | IN_PROGRESS | IN_TEST | RELEASED
  admin_remark TEXT NULL,
  decided_by_name TEXT NULL,
  decided_at TIMESTAMPTZ(6) NULL,
  release_note TEXT NULL,
  released_at TIMESTAMPTZ(6) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  deleted_at TIMESTAMPTZ(6) NULL
);
CREATE INDEX IF NOT EXISTS feedback_items_status_idx ON feedback_items(status);

CREATE TABLE IF NOT EXISTS feedback_events (
  id SERIAL PRIMARY KEY,
  feedback_id INT NOT NULL REFERENCES feedback_items(id) ON DELETE CASCADE,
  from_status TEXT NULL,
  to_status TEXT NOT NULL,
  note TEXT NULL,
  by_name TEXT NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS feedback_events_item_idx ON feedback_events(feedback_id);

-- In-app notifications (feedback status, Ask-admin answers, AI spend alert).
CREATE TABLE IF NOT EXISTS app_notifications (
  id SERIAL PRIMARY KEY,
  user_id INT NOT NULL,
  kind TEXT NOT NULL,              -- FEEDBACK | ASK_ADMIN | AI_SPEND | OTHER
  title TEXT NOT NULL,
  body TEXT NULL,
  link TEXT NULL,
  read_at TIMESTAMPTZ(6) NULL,
  created_at TIMESTAMPTZ(6) NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS app_notifications_user_idx ON app_notifications(user_id, read_at);
