-- Exceptions to clear (management 11-12-2026): resolution paths for the five factory blocks that had no screen.
-- Additive and idempotent (applied from Admin › Maintenance). Late entry, supply-hold release and restore requests are
-- approval_requests rows (types LATE_ENTRY, SUPPLY_RELEASE, ENTRY_RESTORE); a store-lot NABL report is a qa_records row
-- (lot_type STOCK). Only two new tables are needed.

-- Interim values (Summary settings in satya_settings): why the value is interim, who confirms it, valid till.
-- satya_settings.pending_input stays the "interim" flag; Confirm clears it (existing saveSatyaSetting).
CREATE TABLE IF NOT EXISTS interim_values (
  key             text PRIMARY KEY,
  reason          text,
  confirm_by      text,
  valid_till      date,
  updated_by_name text,
  updated_at      timestamptz NOT NULL DEFAULT now()
);

-- Restored deleted entries: one row per restore (copy of the delete record + who / when / why). The entry_deletes row
-- is never deleted – its ref_table becomes 'restored:<id>:<table>' so the same entry can be deleted again later.
CREATE TABLE IF NOT EXISTS entry_restores (
  id                serial PRIMARY KEY,
  delete_id         integer     NOT NULL,
  ref_table         text        NOT NULL,
  ref_id            integer     NOT NULL,
  kind              text        NOT NULL,
  delete_request_id integer,
  delete_reason     text,
  deleted_by_name   text,
  deleted_at        timestamptz,
  snapshot          jsonb       NOT NULL DEFAULT '{}'::jsonb,
  -- approval_requests.id of the restore request; null = Admin restored directly
  request_id        integer,
  restore_reason    text        NOT NULL,
  restored_by_id    integer,
  restored_by_name  text,
  restored_at       timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS entry_restores_ref_idx ON entry_restores (ref_table, ref_id);
