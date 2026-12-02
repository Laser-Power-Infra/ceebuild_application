"""Generate the qap_parameters migration from Puja's Rev3 spec JSON (no literal ';' inside strings)."""
import json, re, sys

spec = json.load(open(sys.argv[1], encoding='utf-8'))
out = sys.argv[2]

CODE = 'MSDSS-GI-STRUCTURES'


def q(v):
    if v is None:
        return 'NULL'
    s = str(v).replace('\\', '\\\\').replace("'", "''").replace(';', '\\x3B').replace('\n', '\\n')
    return "E'" + s + "'"


def n(v):
    return 'NULL::numeric' if v is None else repr(float(v)) + '::numeric'


def basis(quantum):
    t = quantum.lower()
    if 'is 2500' in t:
        return 'IS2500_TABLE', None
    if 'is 4759' in t:
        return 'IS4759', None
    if 'is 1367' in t:
        return 'IS1367', None
    if 'first piece' in t:
        return 'FIRST_PIECE', None
    if 'per section size' in t:
        return 'ONE_PER_SECTION_PER_LOT', 1
    if 'one set of each type' in t:
        return 'FIXED', 4
    if 'each consignment' in t:
        return 'EACH_CONSIGNMENT', 1
    if 'each batch' in t:
        return 'EACH_BATCH', 1
    if 'each lot' in t or 'per lot' in t and t.startswith('thickness') or 'of lots' in t:
        return 'EACH_LOT', 1
    if t.startswith('10%') or '10% measured' in t or '10% dimensions' in t:
        return 'PCT', None
    if t.startswith('100%'):
        return 'ALL', None
    return 'NONE', None


def lot_type(line, app_stage):
    ra = set(line.get('recorded_against', []))
    if 'rm_lot' in ra and 'fab_lot' not in ra:
        return 'RM_LOT'
    if 'galv_lot' in ra:
        return 'GALV_LOT'
    if 'consignment' in ra:
        return 'CONSIGNMENT'
    if 'fab_lot' in ra:
        return 'FAB_LOT'
    return 'ORDER'


def expand(clauses):
    """'2.2–2.5, 2.7' -> ['2.2','2.3','2.4','2.5','2.7']"""
    outl = []
    for part in re.split(r',\s*', clauses):
        m = re.match(r'(\d+)\.(\d+)\s*[–-]\s*(\d+)\.(\d+)', part)
        if m and m.group(1) == m.group(3):
            for i in range(int(m.group(2)), int(m.group(4)) + 1):
                outl.append(f'{m.group(1)}.{i}')
        elif part.strip():
            outl.append(part.strip())
    return outl


fmt_of = {}
for f in spec['formats']:
    for sl in expand(f.get('clauses', '')):
        fmt_of.setdefault(sl, f['code'])

# Computed / rule helpers (data, editable on the order copy)
RULE_FN = {('5.4', 'DFT_LOCAL_MIN'): 'MIN_OF:DFT_READINGS', ('5.4', 'DFT_AVG'): 'AVG_OF:DFT_READINGS'}
EXTRA_MIN = {('5.4', 'DFT_AVG'): 86}
LOCAL_RULE = {('5.4', 'DFT_LOCAL_MIN'): 'ISO1461_LOCAL:STEEL_T'}

meta = {k: v for k, v in spec.items() if k != 'stages'}
sql = []
sql.append("""-- QAP parameter engine (Puja 01-12-2026, Ceebuild_QAP_Inspection_Database_Spec + CB/QAP/MSDSS/001 Rev 3
-- spec): template / order parameter sets -> QAP lines -> parameters, inspection events + values per
-- line at its scope (RM lot / fab lot / galv lot / consignment / order), settings. Additive only.
-- Generated from QAP_CB-QAP-MSDSS-001_Rev3_spec.json. Text never contains a literal semicolon
-- (E-strings with \\x3B) because the migration runner splits statements on it.

CREATE TABLE IF NOT EXISTS qap_param_settings (
  key             TEXT PRIMARY KEY,
  value           NUMERIC(14,3) NOT NULL,
  label           TEXT,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO qap_param_settings (key, value, label) VALUES
  ('SAMPLE_PCT', 10, 'Sample size for "10%" QAP lines (% of the lot pieces)'),
  ('FLAG_SHORTFALL', 1, 'Show QAP-line sampling shortfalls and missing evidence as TO BE ARRANGED (1 = on, 0 = off)'),
  ('BLANK_ROWS', 12, 'Rows on the blank shop-floor formats (F-01..F-08)')
ON CONFLICT (key) DO NOTHING;

CREATE TABLE IF NOT EXISTS qap_param_sets (
  id                  SERIAL PRIMARY KEY,
  code                TEXT NOT NULL,
  qap_no              TEXT NOT NULL,
  rev                 TEXT NOT NULL DEFAULT '0',
  order_id            INTEGER REFERENCES orders(id) ON DELETE CASCADE,
  product_family      TEXT NOT NULL,
  title               TEXT,
  match_keywords      TEXT,
  status              TEXT NOT NULL DEFAULT 'DRAFT',
  source_set_id       INTEGER REFERENCES qap_param_sets(id) ON DELETE SET NULL,
  client_approval_ref TEXT,
  approved_on         DATE,
  pdf_key             TEXT,
  spec_meta           JSONB NOT NULL DEFAULT '{}',
  created_by_name     TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  deleted_at          TIMESTAMPTZ
);
CREATE UNIQUE INDEX IF NOT EXISTS qap_param_sets_master_code_uq ON qap_param_sets(code) WHERE order_id IS NULL;
CREATE UNIQUE INDEX IF NOT EXISTS qap_param_sets_order_uq ON qap_param_sets(order_id) WHERE order_id IS NOT NULL AND deleted_at IS NULL;

CREATE TABLE IF NOT EXISTS qap_param_lines (
  id               SERIAL PRIMARY KEY,
  set_id           INTEGER NOT NULL REFERENCES qap_param_sets(id) ON DELETE CASCADE,
  sl               TEXT NOT NULL,
  stage_no         INTEGER NOT NULL,
  stage_title      TEXT NOT NULL,
  app_stage        TEXT NOT NULL,
  component        TEXT NOT NULL,
  characteristic   TEXT,
  cls              TEXT,
  check_type       TEXT,
  quantum_text     TEXT,
  sampling_basis   TEXT NOT NULL DEFAULT 'NONE',
  sampling_min     INTEGER,
  norms            TEXT,
  record_text      TEXT,
  format_code      TEXT,
  m_role           TEXT,
  c_role           TEXT,
  stage_gate_text  TEXT,
  recorded_against JSONB NOT NULL DEFAULT '[]',
  lot_type         TEXT NOT NULL DEFAULT 'ORDER',
  sort_order       INTEGER NOT NULL DEFAULT 0,
  UNIQUE (set_id, sl)
);

CREATE TABLE IF NOT EXISTS qap_params (
  id              SERIAL PRIMARY KEY,
  line_id         INTEGER NOT NULL REFERENCES qap_param_lines(id) ON DELETE CASCADE,
  code            TEXT NOT NULL,
  name            TEXT NOT NULL,
  ptype           TEXT NOT NULL,
  unit            TEXT,
  min_value       NUMERIC(16,4),
  max_value       NUMERIC(16,4),
  target          TEXT,
  expected        TEXT,
  rule_text       TEXT,
  rule_fn         TEXT,
  tol_minus       NUMERIC(16,4),
  tol_plus        NUMERIC(16,4),
  per_scope       TEXT NOT NULL,
  evidence        BOOLEAN NOT NULL DEFAULT FALSE,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  remarks         TEXT,
  updated_by_name TEXT,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (line_id, code)
);

CREATE TABLE IF NOT EXISTS qap_inspection_events (
  id                 SERIAL PRIMARY KEY,
  order_id           INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  set_id             INTEGER NOT NULL REFERENCES qap_param_sets(id) ON DELETE CASCADE,
  line_id            INTEGER NOT NULL REFERENCES qap_param_lines(id) ON DELETE CASCADE,
  sl                 TEXT NOT NULL,
  app_stage          TEXT NOT NULL,
  lot_type           TEXT NOT NULL,
  lot_id             INTEGER,
  lot_label          TEXT,
  mark_no            TEXT,
  sub_ref            TEXT,
  heat_no            TEXT,
  machine_code       TEXT,
  production_card_id INTEGER,
  sample_count       INTEGER NOT NULL DEFAULT 1,
  event_date         DATE NOT NULL,
  inspector          TEXT,
  witnessed_by       TEXT,
  instrument_no      TEXT,
  inspection_call_id INTEGER,
  status             TEXT NOT NULL DEFAULT 'PASS',
  violations         JSONB NOT NULL DEFAULT '[]',
  ncr_ids            JSONB NOT NULL DEFAULT '[]',
  remarks            TEXT,
  file_key           TEXT,
  file_name          TEXT,
  voided_at          TIMESTAMPTZ,
  void_reason        TEXT,
  created_by_name    TEXT,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS qap_inspection_events_order_idx ON qap_inspection_events(order_id, line_id);
CREATE INDEX IF NOT EXISTS qap_inspection_events_lot_idx ON qap_inspection_events(lot_type, lot_id);

CREATE TABLE IF NOT EXISTS qap_inspection_values (
  id          SERIAL PRIMARY KEY,
  event_id    INTEGER NOT NULL REFERENCES qap_inspection_events(id) ON DELETE CASCADE,
  param_id    INTEGER REFERENCES qap_params(id) ON DELETE SET NULL,
  param_code  TEXT NOT NULL,
  value_text  TEXT,
  value_num   NUMERIC(16,4),
  value_list  JSONB,
  ok          BOOLEAN
);
CREATE INDEX IF NOT EXISTS qap_inspection_values_event_idx ON qap_inspection_values(event_id);

-- Master template: CB/QAP/MSDSS/001 Rev 3 (7 stages, 40 lines, 165 parameters).
""")
m = spec['meta']
sql.append(
    "INSERT INTO qap_param_sets (code, qap_no, rev, order_id, product_family, title, match_keywords, status, approved_on, spec_meta, created_by_name) VALUES\n"
    f"  ({q(CODE)}, {q(m['qap_no'])}, {q(m['rev'])}, NULL, 'GI_STRUCTURES', {q(m['title'])}, "
    f"{q('MSDSS, substation, switchyard, structure, structures, supporting, GI, galvanized, galvanised, pole, LA, lightning, transformer, gantry')}, "
    f"'APPROVED', DATE '2026-12-01', {q(json.dumps(meta, ensure_ascii=False))}::jsonb, 'Seed (Puja Rev 3 spec)')\n"
    "ON CONFLICT DO NOTHING;\n"
)

nlines = nparams = 0
sort = 0
for st in spec['stages']:
    for ln in st['lines']:
        sort += 10
        nlines += 1
        b, mn = basis(ln.get('quantum', ''))
        sql.append(
            "INSERT INTO qap_param_lines (set_id, sl, stage_no, stage_title, app_stage, component, characteristic, cls, check_type, quantum_text, sampling_basis, sampling_min, norms, record_text, format_code, m_role, c_role, stage_gate_text, recorded_against, lot_type, sort_order)\n"
            f"SELECT s.id, {q(ln['sl'])}, {int(st['no'])}, {q(st['title'])}, {q(st.get('app_stage', 'PRODUCTION'))}, {q(ln['component'])}, {q(ln.get('characteristic'))}, {q(ln.get('class'))}, "
            f"{q(ln.get('check_type'))}, {q(ln.get('quantum'))}, {q(b)}, {'NULL' if mn is None else mn}, {q(ln.get('norms'))}, {q(ln.get('record'))}, {q(fmt_of.get(ln['sl']))}, "
            f"{q(ln.get('m'))}, {q(ln.get('c'))}, {q(ln.get('stage_gate'))}, {q(json.dumps(ln.get('recorded_against', [])))}::jsonb, {q(lot_type(ln, st.get('app_stage')))}, {sort}\n"
            f"FROM qap_param_sets s WHERE s.code = {q(CODE)} AND s.order_id IS NULL\n"
            "ON CONFLICT DO NOTHING;\n"
        )
        vals = []
        for i, p in enumerate(ln.get('params', [])):
            nparams += 1
            key = (ln['sl'], p['code'])
            mnv = p.get('min', EXTRA_MIN.get(key))
            rule_fn = RULE_FN.get(key)
            if key in LOCAL_RULE:
                rule_fn = f"{rule_fn}|{LOCAL_RULE[key]}" if rule_fn else LOCAL_RULE[key]
            tgt = p.get('target')
            vals.append(
                f"({q(p['code'])}, {q(p['name'])}, {q(p['type'])}, {q(p.get('unit'))}, {n(mnv)}, {n(p.get('max'))}, {q(None if tgt is None else tgt)}, "
                f"{q(p.get('expected'))}, {q(p.get('rule'))}, {q(rule_fn)}, {q(p.get('per', 'order'))}, {'TRUE' if p.get('evidence') else 'FALSE'}, {i + 1})"
            )
        if vals:
            sql.append(
                "INSERT INTO qap_params (line_id, code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)\n"
                "SELECT l.id, v.code, v.name, v.ptype, v.unit, v.min_value, v.max_value, v.target, v.expected, v.rule_text, v.rule_fn, v.per_scope, v.evidence, v.sort_order\n"
                "FROM (VALUES\n  " + ",\n  ".join(vals) + "\n) AS v(code, name, ptype, unit, min_value, max_value, target, expected, rule_text, rule_fn, per_scope, evidence, sort_order)\n"
                f"JOIN qap_param_lines l ON l.sl = {q(ln['sl'])} JOIN qap_param_sets s ON s.id = l.set_id AND s.code = {q(CODE)} AND s.order_id IS NULL\n"
                "WHERE TRUE \n"
                "ON CONFLICT DO NOTHING;\n"
            )

open(out, 'w', encoding='utf-8', newline='\n').write('\n'.join(sql))
print(nlines, nparams)
