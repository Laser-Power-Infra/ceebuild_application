-- Order -> Mail threads (Puja 01-12-2026, M14 mail 9)
CREATE TABLE IF NOT EXISTS "order_mail_threads" (
  "id" SERIAL PRIMARY KEY,
  "order_id" INTEGER NOT NULL REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
  "thread_id" TEXT NOT NULL,
  "subject" TEXT,
  "participants" TEXT,
  "first_date" TIMESTAMP(3),
  "last_date" TIMESTAMP(3),
  "last_sender" TEXT,
  "msg_count" INTEGER,
  "category" TEXT NOT NULL,
  "category_manual" BOOLEAN NOT NULL DEFAULT false,
  "source" TEXT NOT NULL,
  "match_reason" TEXT,
  "note" TEXT,
  "no_reply_at" TIMESTAMP(3),
  "removed" BOOLEAN NOT NULL DEFAULT false,
  "created_by_name" TEXT,
  "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "order_mail_threads_order_id_thread_id_key" ON "order_mail_threads"("order_id", "thread_id");
CREATE INDEX IF NOT EXISTS "order_mail_threads_thread_id_idx" ON "order_mail_threads"("thread_id");
