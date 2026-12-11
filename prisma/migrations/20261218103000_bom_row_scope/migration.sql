-- BOM row scope (rule 225, Puja 11-12-2026; first use LCC PO 42008150 / CEE-000523). Additive and idempotent.
-- Admin / the BOM owner act on single rows of a BOM, also a ✓ Correct one (it stays ✓ Correct):
--   scope_removed  = "Remove – not in PO scope" (row stays listed on the BOM tab with Restore; out of every plan /
--                    indent / drawing / packing / dispatch list and out of the BOM weight);
--   client_supply  = "Client / other party supply" (on the BOM / AD / packing as "Client supply", never indented,
--                    planned, cut, drawn or dispatched by us);
--   scope_note / scope_by_name / scope_at = the last change (history in bom_line_fixes, kinds SCOPE_*, FAB_SWITCH,
--                    CLIENT_SUPPLY*; every change in edit_logs);
--   scope_check    = "Scope check – not in PO BOQ: …" set when a BOM is read in (amber, never a block, never removes).
-- The Bought-out <-> Fabricated switch is raw.fabOverride (no column).
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS scope_removed BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS client_supply BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS scope_note TEXT;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS scope_by_name TEXT;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS scope_at TIMESTAMPTZ;
ALTER TABLE bom_pieces ADD COLUMN IF NOT EXISTS scope_check TEXT;

-- Lists that count only the rows we supply read these often (partial index: almost every row is FALSE / FALSE).
CREATE INDEX IF NOT EXISTS bom_pieces_scope_out_idx ON bom_pieces (upload_id) WHERE scope_removed OR client_supply;
