-- Orders on machines (backlog 3.3, Puja 08-12-2026): section -> machine per machine type (machines.operation), set on
-- Production plan & machines › Orders on machines. Used as the default machine of a card operation when cards are
-- generated (dailyPlan.ts writeCard). Every change is logged in edit_logs. Additive and idempotent.

CREATE TABLE IF NOT EXISTS section_machine_map (
  id              SERIAL PRIMARY KEY,
  section_key     TEXT        NOT NULL,
  machine_type    TEXT        NOT NULL,
  machine_id      INTEGER     NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS section_machine_map_section_type_key ON section_machine_map (section_key, machine_type);
CREATE INDEX IF NOT EXISTS section_machine_map_machine_idx ON section_machine_map (machine_id);
