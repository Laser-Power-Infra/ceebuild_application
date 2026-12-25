-- Puja 25-12-2026 rule discussion (voice): approvals relayed one at a time to Arpan; offer validity max 7 days with
-- savings reserved for the offer; BOM change after an offer; regular non-kg items monthly rate enquiry.

-- 1. Puja approval relay (one item at a time to the relay person, decision in Puja's name "entered by …").
CREATE TABLE IF NOT EXISTS puja_approval_relay (
  item_key     TEXT PRIMARY KEY,
  relay_name   TEXT NOT NULL,
  relay_mobile TEXT,
  token_hash   TEXT,
  outbox_ref   TEXT,
  sent_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at    TIMESTAMPTZ
);
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('PUJA_APPROVAL_RELAY_ON', 'true', 'Puja approvals go one at a time on WhatsApp to the relay person (Puja 25-12-2026)', 'Approvals', FALSE),
  ('WA_ROUTE_PUJA_APPROVALS', 'Arpan Pal:', 'Relay person for Puja approvals "Name:mobile" (blank mobile = employee master)', 'Approvals', FALSE)
ON CONFLICT (key) DO NOTHING;
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('puja-approval-relay', 'Puja approvals one at a time to Arpan (every 30 min, office hours)', 'SCHEDULED', '*/30 9-18 * * 1-6', TRUE,
   'Every pending approval that needs Puja goes ONE at a time to the relay person (exec_settings WA_ROUTE_PUJA_APPROVALS, default Arpan Pal) on WhatsApp with a one-tap link; the decision is recorded in Puja''s name, entered by the relay person. The next item goes once the previous is decided.',
   'WhatsApp (outbox)', 237)
ON CONFLICT (job_key) DO NOTHING;

-- 2. Offer validity (max 7 days) and what the kept rate relies on, reserved for the offer till validity.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('OFFER_VALIDITY_DAYS', '7', 'Offer validity in days (never more than 7 – Puja 25-12-2026); printed on the offer', 'Offers', FALSE)
ON CONFLICT (key) DO NOTHING;
CREATE TABLE IF NOT EXISTS offer_reservations (
  id              SERIAL PRIMARY KEY,
  docket_id       INTEGER NOT NULL,
  docket_no       TEXT NOT NULL,
  store_id        INTEGER NOT NULL,
  valid_till      DATE NOT NULL,
  -- ACTIVE | RELEASED (validity over) | MOVED_TO_ORDER (PO booked within validity)
  status          TEXT NOT NULL DEFAULT 'ACTIVE',
  order_id        INTEGER,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  closed_at       TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS offer_reservations_active_idx ON offer_reservations (status, docket_id);

-- 3. BOM change after an offer: who asked, and the review (validity, re-cost, VA, ways to cut cost, outcome).
CREATE TABLE IF NOT EXISTS offer_change_asked (
  id              SERIAL PRIMARY KEY,
  docket_id       INTEGER NOT NULL,
  -- PARTY | OUR_SIDE
  asked_by        TEXT NOT NULL,
  note            TEXT,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS offer_change_asked_docket_idx ON offer_change_asked (docket_id, id);
CREATE TABLE IF NOT EXISTS offer_change_reviews (
  id                 SERIAL PRIMARY KEY,
  docket_id          INTEGER NOT NULL,
  offer_send_id      INTEGER,
  bom_check_run_id   INTEGER,
  asked_by           TEXT NOT NULL,
  asked_why          TEXT,
  offer_valid_till   DATE,
  offer_valid        BOOLEAN,
  quoted_value       NUMERIC(16, 2),
  new_cost           NUMERIC(16, 2),
  new_va_pct         NUMERIC(8, 2),
  min_va_pct         NUMERIC(8, 2),
  -- REVISED_OFFER | UNCHANGED | KEPT_WITH_SAVINGS | APPROVAL | EXPIRED
  outcome            TEXT NOT NULL,
  options            JSONB NOT NULL DEFAULT '[]',
  reserved_store_ids INTEGER[] NOT NULL DEFAULT '{}',
  note               TEXT,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS offer_change_reviews_docket_idx ON offer_change_reviews (docket_id, id);
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('offer-reservations', 'Offer reservations: release after validity / move to the order (daily 06:40)', 'SCHEDULED', '40 6 * * *', TRUE,
   'Free stock / offcut rows reserved for an offer (our-side BOM change kept the rate on them) are released when the offer validity (max 7 days) is over; a PO booked against the docket within the validity moves them to that order (IND-<order>-STOCK).',
   'App only', 238)
ON CONFLICT (job_key) DO NOTHING;

-- 4. Regular non-kg items: monthly rate enquiry to 2–3 regular suppliers, replies update the Costing Master.
CREATE TABLE IF NOT EXISTS regular_rate_items (
  id              SERIAL PRIMARY KEY,
  item_key        TEXT NOT NULL UNIQUE,
  label           TEXT NOT NULL,
  spec            TEXT,
  unit            TEXT NOT NULL,
  -- Costing Master kind the rate goes to (subject = item_key): BOUGHT_OUT | NB_RATE
  rate_kind       TEXT NOT NULL DEFAULT 'BOUGHT_OUT',
  suppliers       TEXT[] NOT NULL DEFAULT '{}',
  active          BOOLEAN NOT NULL DEFAULT TRUE,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS regular_rate_quotes (
  id              SERIAL PRIMARY KEY,
  enquiry_id      INTEGER,
  mail_id         INTEGER,
  supplier        TEXT NOT NULL,
  item_key        TEXT,
  rate_in         NUMERIC(14, 4),
  rate_net        NUMERIC(14, 4),
  move_pct        NUMERIC(8, 2),
  fails           TEXT[] NOT NULL DEFAULT '{}',
  -- AUTO (master updated) | PENDING (Puja) | APPROVED | REJECTED
  status          TEXT NOT NULL,
  cost_rate_id    INTEGER,
  raw             JSONB,
  created_by_name TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO regular_rate_items (item_key, label, spec, unit, rate_kind, created_by_name) VALUES
  ('DANGER_PLATE', 'Danger plate', 'Enamelled, as per IS 2551', 'no', 'BOUGHT_OUT', 'migration (Puja 25-12-2026 – suppliers to be set)'),
  ('EARTHING_COIL', 'Earthing coil', 'GI wire coil earthing', 'no', 'BOUGHT_OUT', 'migration (Puja 25-12-2026 – suppliers to be set)'),
  ('FENCING_MESH', 'Fencing mesh (chain link / welded)', 'GI, size as per drawing', 'sqm', 'BOUGHT_OUT', 'migration (Puja 25-12-2026 – suppliers to be set)'),
  ('PHASE_PLATE', 'Phase plates (R/Y/B)', 'Enamelled, set of 3', 'set', 'BOUGHT_OUT', 'migration (Puja 25-12-2026 – suppliers to be set)')
ON CONFLICT (item_key) DO NOTHING;
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('REGULAR_RATE_MAX_DAYS', '30', 'Regular non-kg item rate older than (days) = stale, asked again', 'Regular item rates', FALSE),
  ('REGULAR_RATE_MAX_MOVE_PCT', '10', 'Regular item reply moving more than ±% from the last rate goes to Puja', 'Regular item rates', FALSE),
  ('REGULAR_RATE_MIN_VALIDITY_DAYS', '3', 'Regular item reply with validity below (days) goes to Puja', 'Regular item rates', FALSE),
  ('REGULAR_RATE_REPLY_DAYS', '3', 'Days asked to reply in the regular item enquiry mail', 'Regular item rates', FALSE),
  ('REGULAR_ENQUIRY_AUTOSEND', 'false', 'Regular item enquiry mails queued for n8n by themselves (else DRAFT, Send on Purchase home)', 'Regular item rates', FALSE),
  ('REGULAR_ENQUIRY_TEMPLATE_APPROVED', 'false', 'Puja approved the regular item enquiry mail text', 'Regular item rates', TRUE)
ON CONFLICT (key) DO NOTHING;
INSERT INTO scheduled_jobs (job_key, label, kind, schedule, enabled, description, delivery, sort_order) VALUES
  ('regular-item-rate-enquiry', 'Regular non-kg items – monthly rate enquiry (1st of the month, 08:20)', 'SCHEDULED', '20 8 1 * *', TRUE,
   'Regular items (Costing Master › Regular items) whose master rate is older than REGULAR_RATE_MAX_DAYS: one enquiry, one mail per regular supplier through the steel enquiry n8n path (Laser mailbox); replies passing the checks update the Costing Master with source + date, others go to Puja.',
   'Mail via n8n', 239)
ON CONFLICT (job_key) DO NOTHING;
