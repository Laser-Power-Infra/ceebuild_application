-- Ceebuild UI (App Preview, Puja 03-12-2026, rules 50 and 58): each user's screen language and the
-- screen guides they finished. Separate table so the users table and its queries stay unchanged.
-- Additive only. The app reads and writes it with guarded SQL, so it works before this is applied.
CREATE TABLE IF NOT EXISTS user_ui_prefs (
  user_id     INTEGER PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  lang        TEXT NOT NULL DEFAULT 'en' CHECK (lang IN ('en', 'hi', 'bn', 'or')),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS user_guide_log (
  id          SERIAL PRIMARY KEY,
  user_id     INTEGER REFERENCES users(id) ON DELETE SET NULL,
  screen      TEXT NOT NULL,
  finished_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_guide_log_user_idx ON user_guide_log (user_id, screen);
