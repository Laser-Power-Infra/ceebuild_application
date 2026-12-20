-- Puja 21-12-2026: every WhatsApp message in the chats / groups of the app's number, in and out, kept as a record.
CREATE TABLE IF NOT EXISTS wa_messages (
  id           SERIAL PRIMARY KEY,
  message_id   TEXT        NOT NULL,
  chat_jid     TEXT        NOT NULL,
  chat_name    TEXT,
  from_me      BOOLEAN     NOT NULL DEFAULT false,
  sender       TEXT,
  sender_name  TEXT,
  body         TEXT,
  kind         TEXT,
  quoted_id    TEXT,
  outbox_id    INT,
  sent_at      TIMESTAMPTZ,
  raw          JSONB,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS wa_messages_msg_uq ON wa_messages (message_id, chat_jid);
CREATE INDEX IF NOT EXISTS wa_messages_chat_idx ON wa_messages (chat_jid, sent_at);
