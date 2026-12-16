// Mill test certificates at RM inward (Puja 01-12-2026, spec 7B). Pure rules, unit-tested in tests/stores.test.ts.
//
//  - Heat no(s). are read from the TC (typed, or AI via the existing Gemini helper – optional, cached per
//    file hash, never read twice).
//  - Each heat is checked against the grade limits (tc_limits master, editable; IS 2062 E250 defaults seeded).
//    TC flags are INTERNAL only: never printed on a client document.
//  - Client internal TC (ITC) may be printed for an order only when every heat of its lots is clear.
//  - A corrected mill TC (new version of the same TC) is auto-approved when only clerical fields changed
//    (TC no. / date / addresses / PO ref / invoice / vehicle / consignee …). Any technical change (heat,
//    chemistry, mechanical values, grade, section, qty) needs a review.

export interface TcHeat {
  heatNo: string;
  grade?: string | null;
  sectionLabel?: string | null;
  /** Chemistry %, e.g. { C: 0.21, Mn: 1.2, S: 0.03, P: 0.03, CE: 0.39 } */
  chem?: Record<string, number | null | undefined>;
  /** Mechanical, e.g. { YS: 260, UTS: 430, EL: 24 } (MPa / %) */
  mech?: Record<string, number | null | undefined>;
  qtyKg?: number | null;
}

export interface TcLimit {
  grade: string;
  param: string;
  min: number | null;
  max: number | null;
}

export interface HeatFlag {
  heatNo: string;
  param: string;
  value: number | null;
  limit: string;
  kind: 'OUT_OF_LIMIT' | 'MISSING';
}

const fmtLimit = (l: TcLimit) => (l.min !== null && l.max !== null ? `${l.min}–${l.max}` : l.min !== null ? `≥ ${l.min}` : `≤ ${l.max}`);
const normGrade = (g: string | null | undefined) => String(g ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Flags of one heat against the limits of its grade (default grade when the TC states none). */
export function heatFlags(h: TcHeat, limits: TcLimit[], defaultGrade: string): HeatFlag[] {
  const g = normGrade(h.grade) || normGrade(defaultGrade);
  const mine = limits.filter((l) => normGrade(l.grade) === g || (g.startsWith(normGrade(l.grade)) && normGrade(l.grade).length >= 4));
  const flags: HeatFlag[] = [];
  for (const l of mine) {
    const src = { ...(h.chem ?? {}), ...(h.mech ?? {}) };
    const raw = src[l.param];
    const v = raw === null || raw === undefined || !Number.isFinite(Number(raw)) ? null : Number(raw);
    if (v === null) {
      flags.push({ heatNo: h.heatNo, param: l.param, value: null, limit: fmtLimit(l), kind: 'MISSING' });
      continue;
    }
    if ((l.min !== null && v < l.min) || (l.max !== null && v > l.max)) flags.push({ heatNo: h.heatNo, param: l.param, value: v, limit: fmtLimit(l), kind: 'OUT_OF_LIMIT' });
  }
  return flags;
}

/** Heat is clear when it has no OUT_OF_LIMIT flag (missing values are flags too, unless allowMissing). */
export const heatClear = (flags: HeatFlag[], allowMissing = false) => !flags.some((f) => f.kind === 'OUT_OF_LIMIT' || (!allowMissing && f.kind === 'MISSING'));

/** Client ITC allowed only when there is at least one heat and every heat is clear and every lot has a heat. */
export function itcAllowed(heats: { heatNo: string; clear: boolean }[], lotsWithoutHeat = 0): { allowed: boolean; reason: string | null } {
  if (!heats.length) return { allowed: false, reason: 'No heat recorded from a mill TC.' };
  if (lotsWithoutHeat > 0) return { allowed: false, reason: `${lotsWithoutHeat} lot(s) without a heat no.` };
  const bad = heats.filter((h) => !h.clear).map((h) => h.heatNo);
  return bad.length ? { allowed: false, reason: `Heat(s) not clear: ${bad.join(', ')}` } : { allowed: true, reason: null };
}

/** Fields of a TC that are clerical (paperwork only). Anything else is technical. */
export const CLERICAL_FIELDS = ['tcNo', 'tcDate', 'customerName', 'consignee', 'address', 'poRef', 'invoiceNo', 'invoiceDate', 'vehicleNo', 'remarks', 'signatory'] as const;

export interface TcDoc {
  header: Record<string, string | number | null | undefined>;
  heats: TcHeat[];
}

const canon = (v: unknown) => (v === null || v === undefined ? '' : typeof v === 'number' ? String(Math.round(v * 10000) / 10000) : String(v).trim().toUpperCase().replace(/\s+/g, ' '));

/** Diff of a corrected TC vs the earlier version: changed fields, and whether only clerical ones changed. */
export function tcDiff(prev: TcDoc, next: TcDoc): { clericalOnly: boolean; clerical: string[]; technical: string[] } {
  const clerical: string[] = [];
  const technical: string[] = [];
  const keys = new Set([...Object.keys(prev.header), ...Object.keys(next.header)]);
  for (const k of keys) {
    if (canon(prev.header[k]) === canon(next.header[k])) continue;
    ((CLERICAL_FIELDS as readonly string[]).includes(k) ? clerical : technical).push(k);
  }
  const heatKey = (h: TcHeat) => canon(h.heatNo);
  const pm = new Map(prev.heats.map((h) => [heatKey(h), h]));
  const nm = new Map(next.heats.map((h) => [heatKey(h), h]));
  for (const k of new Set([...pm.keys(), ...nm.keys()])) {
    const a = pm.get(k);
    const b = nm.get(k);
    if (!a || !b) {
      technical.push(`heat ${k} ${a ? 'removed' : 'added'}`);
      continue;
    }
    for (const part of ['chem', 'mech'] as const) {
      const ks = new Set([...Object.keys(a[part] ?? {}), ...Object.keys(b[part] ?? {})]);
      for (const p of ks) if (canon(a[part]?.[p]) !== canon(b[part]?.[p])) technical.push(`heat ${k} ${p}`);
    }
    for (const f of ['grade', 'sectionLabel', 'qtyKg'] as const) if (canon(a[f]) !== canon(b[f])) technical.push(`heat ${k} ${f}`);
  }
  return { clericalOnly: technical.length === 0, clerical, technical };
}

/** Heat numbers typed in one box ("H123, H124 / 55A-12"), de-duplicated, upper case. */
export function parseHeatNos(text: string | null | undefined): string[] {
  const out = new Set<string>();
  for (const t of String(text ?? '').split(/[,;/\n]+/)) {
    const s = t.trim().toUpperCase().replace(/\s+/g, '');
    if (s.length >= 2 && s.length <= 30) out.add(s);
  }
  return [...out];
}

/**
 * Who may upload / attach a mill TC (Puja 10-12-2026 "when the factory person adds the TC, it is not added"): the RM
 * receipt right – Factory (Production) included – and the Purchase login (Puja 16-12-2026). Used by the TC actions and the
 * receipt upload route.
 */
export const TC_UPLOAD_CAP = 'receipt.tc' as const;
/** Staged receipt files (TC, invoice, material photos) live under this prefix; a key from anywhere else is refused. */
export const RM_RECEIPT_FILE_PREFIX = 'rm-receipts/';
export const isRmReceiptFileKey = (k: unknown): k is string => typeof k === 'string' && k.startsWith(RM_RECEIPT_FILE_PREFIX) && !k.includes('..') && k.length <= 400;

/**
 * Puja 10-12-2026: a stored mill TC on a receipt closes its "TC not received" flag (rm_receipt_nabl TO_BE_ARRANGED, set
 * by the purchase entry). Before, the TC record was made but the flag, the receipt's mill TC (rm_receipts.mill_tc_key)
 * and the QA "TO BE ARRANGED" item stayed open, so the TC looked "not added". An open-market receipt needs the NABL
 * report – a mill TC does not close it. null = nothing to change.
 */
export function nablAfterTc(nabl: { openMarket: boolean; nablStatus: string } | null | undefined, tcRef: string | null | undefined): { nablStatus: 'ATTACHED'; nablRef: string } | null {
  if (!nabl || nabl.openMarket || nabl.nablStatus !== 'TO_BE_ARRANGED') return null;
  return { nablStatus: 'ATTACHED', nablRef: `Mill TC ${String(tcRef ?? '').trim() || 'attached'}`.slice(0, 120) };
}
