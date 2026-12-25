-- Puja 25-12-2026: the inspection report keeps the old accepted format (Joint Inspection Report set); the details that no
-- other record holds (NOA, department's letter, inspecting officer, results entered after the inspection).
CREATE TABLE IF NOT EXISTS inspection_report_details (
  order_id       INTEGER PRIMARY KEY,
  also_order_ids INTEGER[] NOT NULL DEFAULT '{}',
  data           JSONB NOT NULL DEFAULT '{}',
  updated_by     TEXT,
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now()
);
