-- Kanta slips (weighbridge slips) + galvanising OUT without challan no. (Puja 09-12-2026).
--  * weighbridge_slips: two slips per vehicle movement (EMPTY = vehicle without load, LOADED = with load), file in S3,
--    AI read cached per file hash (acc_ai_cache, purpose factory_photo_read) only pre-fills; the user confirms.
--  * weighbridge_slip_refs: the movement's slips linked to the record(s) saved with them (galv OUT lot, galv challan,
--    RM receipt, dispatch, outside job-work challan).
--  * galv_out_lots: a galvanising OUT saved with kanta slips instead of a challan no. – status "Challan pending – from
--    Tally" until the Tally job-work OUT / delivery note is linked (auto / Fix) or an Admin types the no. with a reason.
--  * acc_settings GALV_TALLY_CHALLAN_DAYS: ± days between the OUT date and the Tally challan date.
-- Additive, idempotent.

CREATE TABLE IF NOT EXISTS weighbridge_slips (
  id              SERIAL PRIMARY KEY,
  move_key        TEXT        NOT NULL,              -- mv:<random> made by the screen, one per vehicle movement
  stage           TEXT        NOT NULL,              -- GALV_OUT | GALV_IN | RM_INWARD | DISPATCH | OUTSIDE_OUT | OUTSIDE_IN
  kind            TEXT        NOT NULL,              -- EMPTY | LOADED
  s3_key          TEXT,
  file_name       TEXT        NOT NULL,
  file_hash       TEXT        NOT NULL,
  slip_no         TEXT,
  vehicle_no      TEXT,
  weight_kg       NUMERIC(14,3),                     -- tare (EMPTY) / gross (LOADED), as confirmed
  printed_net_kg  NUMERIC(14,3),                     -- net printed on the slip (both weighings on one slip)
  slip_time       TIMESTAMPTZ,
  ai_read         JSONB,
  ai_note         TEXT,
  confirmed_by    TEXT,
  confirmed_at    TIMESTAMPTZ,
  superseded_at   TIMESTAMPTZ,                       -- a newer slip of the same kind replaced it (kept, never deleted)
  created_by      TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS weighbridge_slips_move ON weighbridge_slips (move_key);
CREATE INDEX IF NOT EXISTS weighbridge_slips_hash ON weighbridge_slips (file_hash);

CREATE TABLE IF NOT EXISTS weighbridge_slip_refs (
  id          SERIAL PRIMARY KEY,
  move_key    TEXT        NOT NULL,
  ref_kind    TEXT        NOT NULL,                  -- GALV_OUT_LOT | GALV_CHALLAN | RM_RECEIPT | DISPATCH | OUTSIDE_CHALLAN
  ref_id      INTEGER     NOT NULL,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS weighbridge_slip_refs_key ON weighbridge_slip_refs (move_key, ref_kind, ref_id);
CREATE INDEX IF NOT EXISTS weighbridge_slip_refs_ref ON weighbridge_slip_refs (ref_kind, ref_id);

CREATE TABLE IF NOT EXISTS galv_out_lots (
  id                  SERIAL PRIMARY KEY,
  move_key            TEXT,
  vendor_id           INTEGER,
  galvaniser          TEXT        NOT NULL,
  out_date            DATE        NOT NULL,
  vehicle_no          TEXT,
  std_black_kg        NUMERIC(14,3),
  slip_net_kg         NUMERIC(14,3),                -- kanta net (loaded − empty)
  rm_trail_kg         NUMERIC(14,3),                -- black kg by RM inward backward mapping (std kg/m where no trail)
  black_basis         TEXT        NOT NULL DEFAULT 'RM_TRAIL',          -- RM_TRAIL | KANTA: which one is the lot's black kg
  weight_detail       JSONB,                        -- per mark: pcs, kg, basis, source lots
  status              TEXT        NOT NULL DEFAULT 'CHALLAN_PENDING',   -- CHALLAN_PENDING | LINKED | MANUAL
  challan_ids         INTEGER[]   NOT NULL DEFAULT '{}',
  packing_list_ids    INTEGER[]   NOT NULL DEFAULT '{}',
  tally_key           TEXT,                          -- JW:<guid> | DN:<guid>
  tally_challan_no    TEXT,
  tally_challan_date  DATE,
  tally_kg            NUMERIC(14,3),
  link_source         TEXT,                          -- "Auto – Tally challan" | "Fix – …" | "Admin – typed"
  link_reason         TEXT,
  linked_by           TEXT,
  linked_at           TIMESTAMPTZ,
  created_by          TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE galv_out_lots ADD COLUMN IF NOT EXISTS rm_trail_kg NUMERIC(14,3);
ALTER TABLE galv_out_lots ADD COLUMN IF NOT EXISTS black_basis TEXT NOT NULL DEFAULT 'RM_TRAIL';
ALTER TABLE galv_out_lots ADD COLUMN IF NOT EXISTS weight_detail JSONB;
CREATE INDEX IF NOT EXISTS galv_out_lots_status ON galv_out_lots (status);
CREATE UNIQUE INDEX IF NOT EXISTS galv_out_lots_tally ON galv_out_lots (tally_key) WHERE tally_key IS NOT NULL;

INSERT INTO "acc_settings" ("key", "label", "num_value", "text_value", "unit", "pending_input", "note") VALUES
  ('GALV_TALLY_CHALLAN_DAYS', 'Galvanising OUT – Tally challan date window', 3, NULL, 'days', false, 'Puja 09-12-2026: a galvanising OUT saved with kanta slips takes its challan from the Tally job-work OUT / delivery note of the same galvaniser within ± these days (kg within the recon qty tolerance)')
ON CONFLICT ("key") DO NOTHING;
