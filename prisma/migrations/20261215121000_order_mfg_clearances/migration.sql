-- Manufacturing clearance (MC) register per order (Puja 10-12-2026: "Add every manufacturing clearance against
-- production plan"). An order can have several MCs (lots: "PO and MC Second Lot"); before this the app kept at most one
-- per source (order mail check, planning register lot, MC document). src/lib/orders/mfgClearance.ts (rules),
-- src/modules/orders/server/mfgClearance.ts (register + the one batch read the planning screens use).
--  status    RECORDED (MC no. and / or date known) | TO_CONFIRM (an MC is named but its no. / date is unclear – Puja
--            confirms with the source open) | DISMISSED (not an MC, reason in note; never raised again from that source)
--  source    MANUAL | REGISTER | LEGACY_REGISTER | MAIL_CHECK | DOCUMENT | MAIL_THREAD | AWAITED_REVISION
--  source_key  one row per order + source item: MC:<no. letters / digits> when the MC no. is known, else DOC:<id>,
--            THREAD:<id>, MAILCHECK, REG:<planning no.> … (the backfill and the screens dedupe on it)
--  date_basis  MC = date on the MC / register; MAIL = date of the mail that carried the MC (no date on file)
--  created_by_name = who saved the row (Maintenance runs: system:maint#<run> … – Undo deletes by it);
--  recorded_by     = who / what recorded the MC (person, "Planning register (Samrat)", "Order mail check" …).
-- Additive / idempotent (can be applied from Admin > Maintenance). Before it the screens read the same sources live.
CREATE TABLE IF NOT EXISTS order_mfg_clearances (
  id                serial PRIMARY KEY,
  order_id          int NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  mc_no             text,
  mc_date           date,
  date_basis        text,
  lot               text,
  qty               numeric(16,3),
  qty_unit          text,
  status            text NOT NULL DEFAULT 'RECORDED',
  source            text NOT NULL,
  source_key        text NOT NULL,
  source_ref        text,
  source_link       text,
  note              text,
  recorded_by       text,
  confirmed_by_name text,
  confirmed_at      timestamptz,
  created_by_name   text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT order_mfg_clearances_status_chk CHECK (status IN ('RECORDED', 'TO_CONFIRM', 'DISMISSED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS order_mfg_clearances_key ON order_mfg_clearances (order_id, source_key);
CREATE INDEX IF NOT EXISTS order_mfg_clearances_order_idx ON order_mfg_clearances (order_id);
CREATE INDEX IF NOT EXISTS order_mfg_clearances_created_by_idx ON order_mfg_clearances (created_by_name);
