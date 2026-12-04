-- Weekly client execution report (user 05-12-2026). Additive.
CREATE TABLE IF NOT EXISTS client_report_orders (
  order_id           integer PRIMARY KEY,
  enabled            boolean NOT NULL DEFAULT true,   -- Puja can switch it off per order
  contacts           text NULL,                       -- client contacts (comma-separated mails)
  first_approved_by  text NULL,                       -- first mail per order needs Puja's approval
  first_approved_at  timestamptz NULL,
  updated_by         text NULL,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS client_report_links (
  token       text PRIMARY KEY,
  order_id    integer NOT NULL,
  expires_at  timestamptz NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS client_report_log (
  id         serial PRIMARY KEY,
  order_id   integer NOT NULL,
  status     text NOT NULL,          -- SENT | WOULD_SEND | HELD_FOR_APPROVAL | NO_CONTACT | FAILED
  to_mails   text NULL,
  token      text NULL,
  note       text NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS client_report_log_order_idx ON client_report_log (order_id, created_at);
