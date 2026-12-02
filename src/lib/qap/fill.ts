// QAP fill (pure): the fixed stage library (template) + the order record -> the text that is printed.
// `{key}` placeholders are replaced from record.fill. A key with no value is never printed blank or
// guessed: it is listed in `missing` and printed as "[MISSING: key]", and the QAP stays DRAFT.
// A template row / standard with `when: "<flag>"` is printed only when fill[flag] is yes.

export interface QapRow {
  sl: string;
  comp: string;
  char: string;
  cls: string;
  check: string;
  qty: string;
  norms: string;
  rec: string;
  m: string;
  c: string;
  hold?: string;
  when?: string;
}

export interface QapSection {
  no: number;
  title: string;
  intro?: string;
  rows: QapRow[];
}

export interface QapTemplateBody {
  template_id: string;
  template_version: string;
  description?: string;
  /** [standard, applies to, optional when-flag] */
  standards: string[][];
  sections: QapSection[];
  general_provisions: [string, string][];
  /** Annexure A: inspection formats [code, title, QAP clauses] (v1.2+). */
  annexure_a?: [string, string, string][];
}

/** The order-specific part of a QAP (auto-derived, then admin overrides). */
export interface QapRecord {
  qap_no: string;
  rev: string;
  date: string;
  status: string;
  header_subtitle: string;
  document_control: [string, string][];
  revision_history: [string, string, string, string][];
  scope_intro: string;
  assemblies: [string, string, string, string][];
  assembly_total: string;
  boughtouts_intro: string;
  boughtouts: string[];
  fill: Record<string, string>;
  clarifications_intro: string;
  clarifications: [string, string][];
  approval: { prepared: string; reviewed: string; approved: string };
}

/** Fields an admin may override (the rest comes from the QAP record itself). */
export const OVERRIDE_KEYS = [
  'header_subtitle',
  'document_control',
  'scope_intro',
  'assemblies',
  'assembly_total',
  'boughtouts_intro',
  'boughtouts',
  'fill',
  'clarifications_intro',
  'clarifications',
  'approval',
] as const;

export interface QapCheckpointDef {
  sl: string;
  /** H = hold point, W = witness point */
  kind: 'H' | 'W';
  title: string;
  holdName: string | null;
  code: string;
}

export interface FilledQap {
  template: QapTemplateBody;
  record: QapRecord;
  missing: string[];
  checkpoints: QapCheckpointDef[];
}

const PH = /\{([a-z0-9_]+)\}/g;

export const missingMark = (key: string) => `[MISSING: ${key}]`;

export function isOn(vals: Record<string, string>, flag: string | undefined): boolean {
  if (!flag) return true;
  return /^(yes|y|true|1)$/i.test(String(vals[flag] ?? '').trim());
}

/** Replace {key} from vals; unknown or blank keys are added to `missing`. */
export function fillText(text: string, vals: Record<string, string>, missing: Set<string>): string {
  if (typeof text !== 'string') return text;
  return text.replace(PH, (_m, key: string) => {
    const v = vals[key];
    if (v === undefined || v === null || String(v).trim() === '') {
      missing.add(key);
      return missingMark(key);
    }
    return String(v);
  });
}

/** Placeholder keys used by a text. */
export function placeholders(text: string): string[] {
  return [...String(text ?? '').matchAll(PH)].map((m) => m[1]);
}

const isHold = (c: string) => /^H/i.test(c.trim());
const isWitness = (c: string) => /W/i.test(c);

/** Hold (H) and witness (W) rows of a (filled) template. */
export function checkpointsOf(t: QapTemplateBody): QapCheckpointDef[] {
  const out: QapCheckpointDef[] = [];
  for (const s of t.sections) {
    for (const r of s.rows) {
      if (isHold(r.c)) out.push({ sl: r.sl, kind: 'H', title: r.comp, holdName: r.hold ?? null, code: r.c });
      else if (isWitness(r.c)) out.push({ sl: r.sl, kind: 'W', title: r.comp, holdName: null, code: r.c });
    }
  }
  return out;
}

export function holdRows(t: QapTemplateBody): QapRow[] {
  return t.sections.flatMap((s) => s.rows.filter((r) => isHold(r.c)));
}

const blank = (v: unknown) => v === undefined || v === null || String(v).trim() === '';

/**
 * Fill the template and the record's narrative. Missing = placeholders without a value, plus
 * required narrative that is empty (subtitle, document control values, scope, assemblies, bought-outs).
 */
export function fillQap(template: QapTemplateBody, record: QapRecord): FilledQap {
  const vals = record.fill ?? {};
  const missing = new Set<string>();
  const f = (s: string) => fillText(s, vals, missing);

  const sections: QapSection[] = template.sections.map((s) => ({
    no: s.no,
    title: f(s.title),
    intro: s.intro ? f(s.intro) : undefined,
    rows: s.rows
      .filter((r) => isOn(vals, r.when))
      .map((r) => ({
        ...r,
        comp: f(r.comp),
        char: f(r.char),
        check: f(r.check),
        qty: f(r.qty),
        norms: f(r.norms),
        rec: f(r.rec),
      })),
  }));
  const filledTemplate: QapTemplateBody = {
    ...template,
    standards: template.standards.filter((s) => isOn(vals, s[2])).map((s) => [f(s[0]), f(s[1])]),
    sections,
    general_provisions: template.general_provisions.map(([a, b]) => [f(a), f(b)]),
  };

  const need = (key: string, v: unknown) => {
    if (blank(v)) missing.add(key);
  };
  need('header_subtitle', record.header_subtitle);
  need('scope_intro', record.scope_intro);
  if (!record.document_control?.length) missing.add('document_control');
  for (const [label, value] of record.document_control ?? []) need(`document_control: ${label}`, value);
  if (!record.assemblies?.length) missing.add('assemblies');
  (record.assemblies ?? []).forEach((row, i) => row.forEach((c, j) => need(`assemblies row ${i + 1} col ${j + 1}`, c)));
  need('assembly_total', record.assembly_total);
  if (!record.boughtouts?.length) missing.add('boughtouts');

  const filledRecord: QapRecord = {
    ...record,
    header_subtitle: f(record.header_subtitle ?? ''),
    document_control: (record.document_control ?? []).map(([a, b]) => [a, f(b ?? '')]),
    scope_intro: f(record.scope_intro ?? ''),
    assemblies: (record.assemblies ?? []).map((r) => r.map((c) => f(c ?? '')) as [string, string, string, string]),
    boughtouts_intro: f(record.boughtouts_intro ?? ''),
    boughtouts: (record.boughtouts ?? []).map(f),
    clarifications_intro: f(record.clarifications_intro ?? ''),
    clarifications: (record.clarifications ?? []).map(([a, b]) => [f(a), f(b)]),
  };

  return { template: filledTemplate, record: filledRecord, missing: [...missing].sort(), checkpoints: checkpointsOf(filledTemplate) };
}

/** Overrides = fields of `edited` that differ from `derived` (fill compared per key). */
export function diffOverrides(derived: QapRecord, edited: Partial<QapRecord>): Partial<QapRecord> {
  const out: Record<string, unknown> = {};
  for (const k of OVERRIDE_KEYS) {
    if (!(k in edited)) continue;
    if (k === 'fill') {
      const fill: Record<string, string> = {};
      for (const [fk, fv] of Object.entries(edited.fill ?? {})) {
        const v = String(fv ?? '');
        if (v !== (derived.fill[fk] ?? '')) fill[fk] = v;
      }
      if (Object.keys(fill).length) out.fill = fill;
    } else if (JSON.stringify(edited[k]) !== JSON.stringify(derived[k])) {
      out[k] = edited[k];
    }
  }
  return out as Partial<QapRecord>;
}

/** Derived record with the admin's overrides on top (fill merged per key). */
export function applyOverrides(derived: QapRecord, overrides: Partial<QapRecord> | null | undefined): QapRecord {
  if (!overrides) return derived;
  const merged = { ...derived } as Record<string, unknown>;
  for (const k of OVERRIDE_KEYS) {
    if (!(k in overrides)) continue;
    merged[k] = k === 'fill' ? { ...derived.fill, ...(overrides.fill ?? {}) } : overrides[k];
  }
  return merged as unknown as QapRecord;
}

/** Light shape check of an admin-edited record (JSON from the browser). */
export function cleanEditedRecord(input: unknown): Partial<QapRecord> {
  const o = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
  const str = (v: unknown) => String(v ?? '');
  const rows = (v: unknown, n: number) =>
    Array.isArray(v) ? v.map((r) => (Array.isArray(r) ? Array.from({ length: n }, (_x, i) => str(r[i])) : Array(n).fill(str(r)))) : [];
  const out: Record<string, unknown> = {};
  if ('header_subtitle' in o) out.header_subtitle = str(o.header_subtitle);
  if ('document_control' in o) out.document_control = rows(o.document_control, 2);
  if ('scope_intro' in o) out.scope_intro = str(o.scope_intro);
  if ('assemblies' in o) out.assemblies = rows(o.assemblies, 4);
  if ('assembly_total' in o) out.assembly_total = str(o.assembly_total);
  if ('boughtouts_intro' in o) out.boughtouts_intro = str(o.boughtouts_intro);
  if ('boughtouts' in o) out.boughtouts = Array.isArray(o.boughtouts) ? o.boughtouts.map(str) : [];
  if ('fill' in o) {
    const f = (o.fill && typeof o.fill === 'object' ? o.fill : {}) as Record<string, unknown>;
    out.fill = Object.fromEntries(Object.entries(f).map(([k, v]) => [k, str(v)]));
  }
  if ('clarifications_intro' in o) out.clarifications_intro = str(o.clarifications_intro);
  if ('clarifications' in o) out.clarifications = rows(o.clarifications, 2);
  if ('approval' in o) {
    const a = (o.approval && typeof o.approval === 'object' ? o.approval : {}) as Record<string, unknown>;
    out.approval = { prepared: str(a.prepared), reviewed: str(a.reviewed), approved: str(a.approved) };
  }
  return out as Partial<QapRecord>;
}
