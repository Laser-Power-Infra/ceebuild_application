-- Puja 20-12-2026: every WhatsApp message and its follow-ups (sent, reminder, reply, closed) kept in the app.
CREATE TABLE IF NOT EXISTS wa_outbox_events (
  id          SERIAL PRIMARY KEY,
  outbox_id   INT         NOT NULL,
  event       TEXT        NOT NULL,
  detail      TEXT,
  sent_to     TEXT,
  provider_id TEXT,
  by_name     TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS wa_outbox_events_outbox_idx ON wa_outbox_events (outbox_id, id);
