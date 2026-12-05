-- Machine stages (Puja 05-12-2026): the "pick your machine" screen groups machines by function in plant workflow
-- order. Order and names live here (Masters -> Machine stages; Admin or Satya reorder / rename / move machines).
-- Additive only. Read by the app with guarded raw SQL (works before this is applied).
CREATE TABLE IF NOT EXISTS machine_stages (
  id               SERIAL PRIMARY KEY,
  name             TEXT NOT NULL UNIQUE,
  hi_name          TEXT,
  sort_order       INT NOT NULL DEFAULT 0,
  active           BOOLEAN NOT NULL DEFAULT TRUE,
  updated_by_name  TEXT,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);
ALTER TABLE machines ADD COLUMN IF NOT EXISTS stage_id INT REFERENCES machine_stages(id) ON DELETE SET NULL;

INSERT INTO machine_stages (name, hi_name, sort_order, updated_by_name) VALUES
  ('Cutting',   'कटिंग',     1, 'migration'),
  ('Notching',  'नॉचिंग',    2, 'migration'),
  ('Punching',  'पंचिंग',    3, 'migration'),
  ('Bending',   'बेंडिंग',   4, 'migration'),
  ('Numbering', 'नंबरिंग',   5, 'migration'),
  ('Welding',   'वेल्डिंग',  6, 'migration'),
  ('Annealing', 'एनीलिंग',   7, 'migration')
ON CONFLICT (name) DO NOTHING;

-- Machines per stage (Puja's list 05-12-2026); only machines not yet assigned.
UPDATE machines m SET stage_id = s.id FROM machine_stages s, (VALUES
  ('UP-1','Cutting'),('PP1','Cutting'),('PP11','Cutting'),('SH1','Cutting'),
  ('BULL','Notching'),
  ('PP4','Punching'),('PP5','Punching'),('PP8','Punching'),('PP9','Punching'),('PP12','Punching'),('PP14','Punching'),('PP15','Punching'),('PP16','Punching'),('PP17','Punching'),
  ('PP3','Bending'),('PP13','Bending'),
  ('PP6','Numbering'),('HYD-PRESS','Numbering'),
  ('W1','Welding'),('W2','Welding'),('W3','Welding'),('ARC1','Welding'),('201I','Welding'),
  ('ANN1','Annealing')
) AS v(code, stage)
WHERE upper(m.code) = upper(v.code) AND s.name = v.stage AND m.stage_id IS NULL;
