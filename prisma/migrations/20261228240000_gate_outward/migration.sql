-- Gate outward register (Puja 21-12-2026, "Ceebuild – All Sheets" OUT tab): every outgoing challan (GI out, sale, job
-- work) as-is in gate_inward_lines with direction OUT, for the contractor bill trail (respective incoming / outgoing).
-- Additive only.
ALTER TABLE "gate_inward_lines" ADD COLUMN IF NOT EXISTS "direction" TEXT NOT NULL DEFAULT 'IN';
ALTER TABLE "gate_inward_lines" ADD COLUMN IF NOT EXISTS "challan_no" TEXT;
CREATE INDEX IF NOT EXISTS "gate_inward_lines_challan" ON "gate_inward_lines" ("challan_no");
