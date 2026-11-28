-- QAP per order (Puja, M28): versioned stage-library templates, one QAP per order, its revisions
-- (with the rendered PDF) and hold / witness checkpoints. Additive only.
-- The template QAP-GI-STRUCTURES v1.0 is seeded by the app on first use (src/modules/qap/server/template.ts)
-- because its JSON text contains semicolons, which the migration runner splits on.

CREATE TABLE IF NOT EXISTS "qap_templates" (
    "id" SERIAL PRIMARY KEY,
    "template_id" TEXT NOT NULL,
    "version" TEXT NOT NULL,
    "body" JSONB NOT NULL,
    "note" TEXT,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE UNIQUE INDEX IF NOT EXISTS "qap_templates_template_id_version_key" ON "qap_templates" ("template_id", "version");

CREATE TABLE IF NOT EXISTS "order_qaps" (
    "id" SERIAL PRIMARY KEY,
    "order_id" INTEGER NOT NULL,
    "template_row_id" INTEGER NOT NULL,
    "qap_no" TEXT NOT NULL,
    "serial" INTEGER NOT NULL,
    "short_code" TEXT NOT NULL,
    "rev" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'DRAFT',
    "overrides" JSONB,
    "missing" JSONB,
    "client_format" BOOLEAN NOT NULL DEFAULT FALSE,
    "client_format_note" TEXT,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "order_qaps_order_id_fkey" FOREIGN KEY ("order_id") REFERENCES "orders"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "order_qaps_template_row_id_fkey" FOREIGN KEY ("template_row_id") REFERENCES "qap_templates"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "order_qaps_status_chk" CHECK ("status" IN ('DRAFT', 'INTERNAL_REVIEW', 'SENT', 'COMMENTS_RECEIVED', 'REVISED', 'APPROVED'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "order_qaps_order_id_key" ON "order_qaps" ("order_id");
CREATE UNIQUE INDEX IF NOT EXISTS "order_qaps_qap_no_key" ON "order_qaps" ("qap_no");
CREATE UNIQUE INDEX IF NOT EXISTS "order_qaps_serial_key" ON "order_qaps" ("serial");

CREATE TABLE IF NOT EXISTS "order_qap_revisions" (
    "id" SERIAL PRIMARY KEY,
    "qap_id" INTEGER NOT NULL,
    "rev" INTEGER NOT NULL,
    "status" TEXT NOT NULL,
    "change_note" TEXT NOT NULL,
    "record" JSONB NOT NULL,
    "pdf" BYTEA NOT NULL,
    "pdf_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sent_date" DATE,
    "sent_to" TEXT,
    "comments_date" DATE,
    "comments" TEXT,
    "approved_date" DATE,
    "approved_by_name" TEXT,
    "created_by_name" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_qap_revisions_qap_id_fkey" FOREIGN KEY ("qap_id") REFERENCES "order_qaps"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "order_qap_revisions_qap_id_rev_key" ON "order_qap_revisions" ("qap_id", "rev");

CREATE TABLE IF NOT EXISTS "order_qap_checkpoints" (
    "id" SERIAL PRIMARY KEY,
    "qap_id" INTEGER NOT NULL,
    "sl" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "hold_name" TEXT,
    "code" TEXT NOT NULL,
    "planned_date" DATE,
    "call_date" DATE,
    "response" TEXT,
    "response_date" DATE,
    "released_date" DATE,
    "records_note" TEXT,
    "updated_by_name" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "order_qap_checkpoints_qap_id_fkey" FOREIGN KEY ("qap_id") REFERENCES "order_qaps"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "order_qap_checkpoints_kind_chk" CHECK ("kind" IN ('H', 'W'))
);
CREATE UNIQUE INDEX IF NOT EXISTS "order_qap_checkpoints_qap_id_sl_key" ON "order_qap_checkpoints" ("qap_id", "sl");
