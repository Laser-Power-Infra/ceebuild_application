-- Page access per person (Puja 24-12-2026, like the Armouring dashboard's /dev/access): the Admin narrows a login's
-- role page by page to 'none' (hidden) or 'read' (open, no save). No row = the role's own access (nobody loses access
-- by this migration). Additive and idempotent.
CREATE TABLE IF NOT EXISTS page_access (
  user_id     INTEGER     NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page        TEXT        NOT NULL,
  level       TEXT        NOT NULL CHECK (level IN ('none', 'read', 'write')),
  updated_by  TEXT        NOT NULL DEFAULT '',
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, page)
);
