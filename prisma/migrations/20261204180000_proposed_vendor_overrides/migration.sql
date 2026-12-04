-- Admin's proposed vendor per section + order in the Daily Plan "Stock missing" box (user 04-12-2026). Additive only.
CREATE TABLE IF NOT EXISTS proposed_vendor_overrides (
  id          serial PRIMARY KEY,
  order_id    integer NOT NULL,
  section_key text NOT NULL,
  vendor      text NOT NULL,
  set_by      text NULL,
  set_at      timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS proposed_vendor_overrides_order_section ON proposed_vendor_overrides (order_id, upper(section_key));
