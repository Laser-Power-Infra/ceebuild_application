-- Stores (Puja 05-12-2026): (1) the item master takes every section / item from every indent ever made (RM, bought-out,
-- ERP, stores) - data only, done by the app's "Add items from all indents" (no SQL here); (2) semi-finished / finished
-- products can be received into the store with the production stage completed and the work remaining; (3) issue
-- against an employee code; (4) physical stock count entered on the floor, confirmed by Satya -> ADJ move.
-- NEW TABLES ONLY (store_moves / store_items unchanged), so the app works before this is applied.

-- Details of a store move that the plain move does not carry: WIP / finished-product receipts and employee issues.
CREATE TABLE IF NOT EXISTS store_move_details (
  move_id      INT PRIMARY KEY,
  item_kind    TEXT NOT NULL,            -- SEMI_FINISHED | FINISHED | ISSUE_EMPLOYEE
  order_id     INT,
  mark_no      TEXT,
  part_no      TEXT,
  pcs          INT,
  kg           NUMERIC(14,3),
  stage_done   TEXT,                     -- last production stage completed (CUTTING … PACKING); FINISHED = all
  stages_left  TEXT[] NOT NULL DEFAULT '{}',
  work_left    TEXT,                     -- what is still to be done, in words
  person_id    INT,
  emp_code     TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS store_move_details_order_idx ON store_move_details (order_id, mark_no);
CREATE INDEX IF NOT EXISTS store_move_details_emp_idx ON store_move_details (emp_code);

-- Physical stock count of a stores item: entered on the floor, confirmed by Satya -> ADJ move (book follows the floor).
CREATE TABLE IF NOT EXISTS store_counts (
  id                SERIAL PRIMARY KEY,
  item_id           INT NOT NULL,
  count_date        DATE NOT NULL,
  book_qty          NUMERIC(14,3) NOT NULL,
  physical_qty      NUMERIC(14,3) NOT NULL,
  status            TEXT NOT NULL DEFAULT 'ENTERED', -- ENTERED | CONFIRMED | REJECTED
  remarks           TEXT,
  counted_by_name   TEXT,
  counted_at        TIMESTAMPTZ NOT NULL DEFAULT now(),
  confirmed_by_name TEXT,
  confirmed_at      TIMESTAMPTZ,
  adj_move_id       INT
);
CREATE INDEX IF NOT EXISTS store_counts_item_idx ON store_counts (item_id, count_date);
