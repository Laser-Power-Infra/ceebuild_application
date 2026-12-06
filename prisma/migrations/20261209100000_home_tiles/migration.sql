-- Home "What needs you today" (Puja 06-12-2026): stale-data days for the tiles' "as of" line, and action holds
-- (hold pauses the due date). Additive, idempotent.
ALTER TABLE cockpit_settings ADD COLUMN IF NOT EXISTS data_stale_days INTEGER NOT NULL DEFAULT 2;

CREATE TABLE IF NOT EXISTS cockpit_action_holds (
  id               SERIAL PRIMARY KEY,
  action_key       TEXT NOT NULL,
  reason           TEXT NOT NULL,
  held_by_name     TEXT NOT NULL,
  held_at          TIMESTAMPTZ(6) NOT NULL DEFAULT now(),
  released_at      TIMESTAMPTZ(6),
  released_by_name TEXT
);
CREATE INDEX IF NOT EXISTS cockpit_action_holds_key_idx ON cockpit_action_holds (action_key);
