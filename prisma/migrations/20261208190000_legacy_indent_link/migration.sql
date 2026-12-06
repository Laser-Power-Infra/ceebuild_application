-- Old indents of closed contracts (Puja 06-12-2026): each register mark is linked to the indent line auto-created for
-- it (rm_indents.status = 'LEGACY', record only). Additive.
ALTER TABLE register_lines ADD COLUMN IF NOT EXISTS app_indent_line_id integer;
CREATE INDEX IF NOT EXISTS register_lines_app_indent_line_idx ON register_lines (app_indent_line_id);
