-- Rule 294 (Puja 21-12-2026): the 6 am review's drawing-tolerance fill is applied at once (within the mark's approved
-- drawing plus tolerance), so the daily cutting plan carries the adjusted lengths. Remnant fill still waits for Puja.
INSERT INTO exec_settings (key, value, label, grp, pending_input) VALUES
  ('CUTTING_REVIEW_TOL_AUTO', 'true', '6 am cutting review: apply the drawing-tolerance fill automatically (true / false) – lengths only within the approved drawing tolerance, never shortened', 'Production', FALSE)
ON CONFLICT (key) DO NOTHING;
