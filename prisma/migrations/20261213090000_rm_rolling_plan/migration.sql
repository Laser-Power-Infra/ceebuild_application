-- Rolling, delivery & unloading plan (Puja 08-12-2026). Additive and idempotent (Maintenance page can apply it).
-- Purchase enters the mill's expected rolling of placed RM orders per supplier + section; the rows feed the RM date of
-- the production forecast (ready for inspection) and, when the RM arrives, the draft cards from received material.

ALTER TABLE party_master ADD COLUMN IF NOT EXISTS transit_days INT;

CREATE TABLE IF NOT EXISTS rm_rolling_plan (
  id               SERIAL PRIMARY KEY,
  vendor_id        INT REFERENCES party_master(id) ON DELETE SET NULL,
  vendor_name      TEXT NOT NULL,
  section          TEXT NOT NULL,
  section_key      TEXT NOT NULL,
  rolling_date     DATE NOT NULL,
  dispatch_date    DATE,
  arrival_date     DATE NOT NULL,
  unloading_date   DATE,
  unloading_note   TEXT,
  qty_mt           NUMERIC(12, 3),
  note             TEXT,
  -- PLANNED | RECEIVED | CANCELLED
  status           TEXT NOT NULL DEFAULT 'PLANNED',
  received_at      TIMESTAMPTZ,
  status_reason    TEXT,
  created_by_name  TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by_name  TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rm_rolling_plan_open_idx ON rm_rolling_plan (status, section_key, arrival_date);

INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('ROLL_TRANSIT_DAYS', '2', 'Rolling plan: transit days rolling -> arrival when the supplier master has none', 'RM rolling plan', TRUE),
  ('ROLL_DISPATCH_DAYS', '1', 'Rolling plan: expected dispatch = rolling date + days', 'RM rolling plan', TRUE),
  ('ROLL_DELAY_RED_DAYS', '3', 'Rolling plan: "Rolling delayed" turns red this many days after the rolling date', 'RM rolling plan', TRUE)
ON CONFLICT (key) DO NOTHING;

-- First entries (Puja 08-12-2026, Aanchal): Flat 100x5 rolls Wed 09-12, Flat 50x6 / 50x8 Thu 10-12, Channel 100x50 Fri 11-12.
-- Dispatch = rolling + 1 day, arrival = rolling + the supplier's transit days (else 2); editable on the screen. The app
-- re-keys the section through the section master when it reads the row. Idempotent.
INSERT INTO rm_rolling_plan (vendor_id, vendor_name, section, section_key, rolling_date, dispatch_date, arrival_date, unloading_date, note, created_by_name)
SELECT v.id, coalesce(v.name, 'Aanchal Ispat Limited'), x.section, x.section_key, x.rolling::date, x.rolling::date + 1,
       x.rolling::date + coalesce(v.transit_days, 2), x.rolling::date + coalesce(v.transit_days, 2), 'First entry – Puja 08-12-2026', 'system:migration'
FROM (VALUES ('Flat 100x5', 'FLAT100X5', '2026-12-09'), ('Flat 50x6', 'FLAT50X6', '2026-12-10'), ('Flat 50x8', 'FLAT50X8', '2026-12-10'), ('Channel 100x50', 'ISMC100X50', '2026-12-11')) AS x(section, section_key, rolling)
LEFT JOIN LATERAL (SELECT p.id, p.name, p.transit_days FROM party_master p WHERE p.name ILIKE 'Aanchal%' AND p.active ORDER BY p.id LIMIT 1) v ON TRUE
WHERE NOT EXISTS (SELECT 1 FROM rm_rolling_plan r WHERE r.section = x.section AND r.rolling_date = x.rolling::date AND r.vendor_name ILIKE 'Aanchal%');
