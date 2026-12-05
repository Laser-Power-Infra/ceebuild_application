// Difference rules computed from the legacy rows (S1 movement, S4 planning, S2 drawings, S3 machines,
// derived workbook) against the new masters. Pure: inputs are plain rows, output is difference rows.
// The old value is never changed – a difference is only listed (status open / accepted / corrected).
// tests/legacyDiffs.test.ts

import { pctDiff } from './sectionWeights';

export interface DiffRow {
  rule: string;
  lgRowId: number | null;
  sourceCode: string | null;
  entity: string;
  entityKey: string;
  field: string;
  oldValue: string | null;
  newValue: string | null;
  diff: string | null;
  diffPct: number | null;
  refRows: number;
  details?: Record<string, unknown>;
}

export interface MoveRow {
  lgRowId: number;
  id: string;
  itemKey: string;
  avgWt: number | null;
  avgWtRaw: string;
  qty: number;
  kg: number;
  purpose: string;
  party: string;
  date: string | null;
  planKey: string;
  partyPo: string;
}

export interface PlanLine {
  lgRowId: number;
  row: number;
  key: string;
  itemKey: string;
  sectionKey: string | null;
  partyPo: string;
  reqNos: number | null;
  cells: Record<string, string>;
}

export interface StdItem {
  code: string;
  stdUnitWt: number | null;
}

const fmt = (n: number | null | undefined, d = 3) => (n === null || n === undefined || !Number.isFinite(n) ? null : String(Math.round(n * 10 ** d) / 10 ** d));
export const num = (v: unknown): number | null => {
  const s = String(v ?? '').replace(/,/g, '').trim();
  return /^-?\d+(\.\d+)?$/.test(s) ? Number(s) : null;
};
const blankOrNa = (v: string | undefined) => !v || !v.trim() || /^#(N\/A|REF!|VALUE!|DIV\/0!)/i.test(v.trim());

/** "12-Jun-2025" / "2026-11-17" / "11/25/26" -> yyyy-mm-dd (UTC), else null. */
export function parseLegacyDate(v: string | null | undefined): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = s.match(/^(\d{1,2})-(\d{1,2})-(\d{4})$/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const mon = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  m = s.match(/^(\d{1,2})[-\s]([A-Za-z]{3})[A-Za-z]*[-\s](\d{2,4})$/);
  if (m) {
    const mi = mon.indexOf(m[2].toLowerCase());
    if (mi < 0) return null;
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${String(mi + 1).padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  }
  m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  if (m) {
    const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${y}-${m[1].padStart(2, '0')}-${m[2].padStart(2, '0')}`;
  }
  return null;
}
export const daysBetween = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);

/** D1 (S1): recorded unit weight per item and value vs standard; placeholder 1.0 and 0 are always listed. */
export function d1Movement(moves: MoveRow[], items: Map<string, StdItem>, tolPct: number): DiffRow[] {
  const groups = new Map<string, MoveRow[]>();
  for (const m of moves) {
    if (!items.has(m.itemKey)) continue;
    const k = `${m.itemKey}\u0000${m.avgWtRaw.trim()}`;
    groups.set(k, [...(groups.get(k) ?? []), m]);
  }
  const out: DiffRow[] = [];
  for (const rows of groups.values()) {
    const it = items.get(rows[0].itemKey)!;
    const old = rows[0].avgWt;
    const std = it.stdUnitWt;
    const p = pctDiff(old, std);
    const placeholder = old === 1;
    if (!placeholder && old !== 0 && (p === null || Math.abs(p) <= tolPct)) continue;
    if (std === null && !placeholder) continue;
    out.push({
      rule: 'D1',
      lgRowId: rows[0].lgRowId,
      sourceCode: 'S1',
      entity: 'item',
      entityKey: `${it.code} | S1 recorded ${rows[0].avgWtRaw.trim() || '(blank)'}`,
      field: 'unit wt (kg/pc)',
      oldValue: rows[0].avgWtRaw.trim() || null,
      newValue: fmt(std),
      diff: placeholder ? 'placeholder 1.0' : old === 0 ? 'recorded 0' : `${p! > 0 ? '+' : ''}${p}%`,
      diffPct: p,
      refRows: rows.length,
      details: { s1Ids: rows.slice(0, 20).map((r) => r.id) },
    });
  }
  return out;
}

/** D1 (S4): Unit Wt per Pc and PRODUCTION UNIT WEIGHT vs standard. */
export function d1Planning(lines: PlanLine[], items: Map<string, StdItem>, tolPct: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const std = items.get(l.itemKey)?.stdUnitWt ?? null;
    if (std === null) continue;
    for (const f of ['Unit Wt per Pc', 'PRODUCTION UNIT WEIGHT']) {
      const old = num(l.cells[f]);
      const p = pctDiff(old, std);
      if (old === null || p === null || Math.abs(p) <= tolPct) continue;
      out.push(planDiff('D1', l, f, l.cells[f], fmt(std), `${p > 0 ? '+' : ''}${p}%`, p));
    }
  }
  return out;
}

function planDiff(rule: string, l: PlanLine, field: string, oldValue: string | null | undefined, newValue: string | null, diff: string | null, diffPct: number | null, details?: Record<string, unknown>): DiffRow {
  return { rule, lgRowId: l.lgRowId, sourceCode: 'S4', entity: 'planning_line', entityKey: `${l.key} (row ${l.row})`, field, oldValue: oldValue?.trim() || null, newValue, diff, diffPct, refRows: 1, details };
}

/** D2: S4 RM kg/m (both columns) vs section master – any difference. */
export function d2(lines: PlanLine[], kgm: Map<string, number>): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const std = l.sectionKey ? kgm.get(l.sectionKey) : undefined;
    if (!std) continue;
    for (const f of ['RM UNIT WEIGHT/MTR (KG)', 'RM UNIT WEIGHT/MTR (KG)as IS']) {
      const old = num(l.cells[f]);
      if (old === null || old === 0 || Math.abs(old - std) < 0.0005) continue;
      const p = pctDiff(old, std);
      out.push(planDiff('D2', l, f, l.cells[f], fmt(std), `${p! > 0 ? '+' : ''}${p}%`, p));
    }
  }
  return out;
}

/** D3: requirement kg (and RM INDENT WEIGHT) vs req pcs x standard unit weight. */
export function d3(lines: PlanLine[], items: Map<string, StdItem>, tolPct: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const std = items.get(l.itemKey)?.stdUnitWt ?? null;
    if (std === null || l.reqNos === null) continue;
    const want = l.reqNos * std;
    for (const f of ['PRODUCTION REQUIREMENT_QTY_KG', 'RM INDENT WEIGHT']) {
      const old = num(l.cells[f]);
      const p = pctDiff(old, want);
      if (old === null || p === null || Math.abs(p) <= tolPct) continue;
      out.push(planDiff('D3', l, f, l.cells[f], fmt(want), `${p > 0 ? '+' : ''}${p}%`, p, { reqNos: l.reqNos, stdUnitWt: std }));
    }
  }
  return out;
}

/** D5: RM received vs ordered (planning). */
export function d5(lines: PlanLine[], tolPct: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const ord = num(l.cells['RM ORDER QTY']);
    const rec = num(l.cells['RM RECEIVED QTY']) ?? 0;
    if (!ord || ord <= 0) continue;
    const p = pctDiff(rec, ord)!;
    if (Math.abs(p) <= tolPct) continue;
    out.push(planDiff('D5', l, 'RM RECEIVED QTY vs RM ORDER QTY', `${l.cells['RM RECEIVED QTY'] || '0'} received`, `${l.cells['RM ORDER QTY']} ordered`, p < 0 ? `short ${fmt(ord - rec)} (${p}%)` : `excess ${fmt(rec - ord)} (+${p}%)`, p));
  }
  return out;
}

export const MOVE_PROCESS: [RegExp, string][] = [
  [/^RE-?GI/, 'RE-GALVANISING'],
  [/^GAL/, 'GALVANISING'],
  // "ANIL" in the old sheets = annealing (user 05-12-2026).
  [/^ANIL/, 'ANNEALING'],
  [/^JOB/, 'JOB WORK'],
];

/**
 * D6: balance per process and party = Σ out − Σ in (pcs and kg). Listed when negative, or open with no
 * movement for more than `days` days before `asOf`, or nothing came back. `partyOf` maps a spelling to the
 * party master name; `legacy` gives the derived-workbook balance kg as the old value.
 */
export function d6(moves: MoveRow[], partyOf: (s: string) => string, asOf: string, days: number, legacy: Map<string, string>): DiffRow[] {
  type Bal = { process: string; party: string; outPcs: number; inPcs: number; outKg: number; inKg: number; lastOut: string | null; lastIn: string | null; first: number; rows: number };
  const bal = new Map<string, Bal>();
  for (const m of moves) {
    const purpose = m.purpose.toUpperCase().trim();
    const proc = MOVE_PROCESS.find(([re]) => re.test(purpose))?.[1];
    if (!proc) continue;
    const party = m.party && m.party !== '0' ? partyOf(m.party) : '(party not entered)';
    const k = `${proc}|${party}`;
    const b = bal.get(k) ?? { process: proc, party, outPcs: 0, inPcs: 0, outKg: 0, inKg: 0, lastOut: null, lastIn: null, first: m.lgRowId, rows: 0 };
    const isOut = /OUT$/.test(purpose);
    if (isOut) {
      b.outPcs += m.qty;
      b.outKg += m.kg;
      if (m.date && (!b.lastOut || m.date > b.lastOut)) b.lastOut = m.date;
    } else {
      b.inPcs += m.qty;
      b.inKg += m.kg;
      if (m.date && (!b.lastIn || m.date > b.lastIn)) b.lastIn = m.date;
    }
    b.rows++;
    bal.set(k, b);
  }
  const out: DiffRow[] = [];
  for (const [k, b] of bal) {
    const pcs = b.outPcs - b.inPcs;
    const kg = b.outKg - b.inKg;
    const last = [b.lastOut, b.lastIn].filter(Boolean).sort().pop() ?? null;
    const idle = last ? daysBetween(last, asOf) : null;
    const reasons: string[] = [];
    if (pcs < 0 || kg < -0.5) reasons.push('negative – more received than sent');
    if (b.outPcs > 0 && b.inPcs === 0) reasons.push('nothing received back');
    if (Math.abs(pcs) > 0 && idle !== null && idle > days) reasons.push(`no movement for ${idle} days`);
    if (b.party === '(party not entered)') reasons.push('party not entered');
    if (!reasons.length) continue;
    out.push({
      rule: 'D6',
      lgRowId: b.first,
      sourceCode: 'S1',
      entity: 'party_balance',
      entityKey: k,
      field: 'balance kg (out − in)',
      oldValue: legacy.get(k) ?? null,
      newValue: fmt(kg, 2),
      diff: reasons.join('; '),
      diffPct: null,
      refRows: b.rows,
      details: { balancePcs: fmt(pcs, 2), outPcs: b.outPcs, inPcs: b.inPcs, outKg: fmt(b.outKg, 2), inKg: fmt(b.inKg, 2), lastOut: b.lastOut, lastIn: b.lastIn, asOf },
    });
  }
  return out;
}

export const STAGE_COLS: [string, RegExp][] = [
  ['ANL_OUT', /^ANIL OUT$/],
  ['ANL_IN', /^ANIL IN$/],
  ['GAL_OUT', /^(GAL OUT|RE-GI OUT)$/],
  ['GAL_IN', /^(GAL IN|RE-GI IN)$/],
  ['SEGREGATION', /^SEGREGATION$/],
  ['SALE', /^SALE$/],
];

/** Σ pcs per stage per planning key from S1. */
export function stageSums(moves: MoveRow[]): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const m of moves) {
    if (!m.planKey) continue;
    const st = STAGE_COLS.find(([, re]) => re.test(m.purpose.toUpperCase().trim()))?.[0];
    if (!st) continue;
    const r = out.get(m.planKey) ?? {};
    r[st] = (r[st] ?? 0) + m.qty;
    out.set(m.planKey, r);
  }
  return out;
}

/** D7: S4 stage qty columns (#N/A in the sheet) vs the S1 movements of the same planning line. */
export function d7(lines: PlanLine[], sums: Map<string, Record<string, number>>): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const s = sums.get(l.key);
    const diffs: string[] = [];
    const olds: string[] = [];
    const news: string[] = [];
    for (const [st] of STAGE_COLS) {
      const oldRaw = l.cells[st] ?? '';
      const nv = s?.[st] ?? 0;
      const ov = num(oldRaw);
      const differs = blankOrNa(oldRaw) ? nv !== 0 : ov !== nv;
      olds.push(`${st} ${oldRaw.trim() || 'blank'}`);
      news.push(`${st} ${nv}`);
      if (differs) diffs.push(st);
    }
    if (!diffs.length) continue;
    out.push(planDiff('D7', l, 'stage qty (ANL / GAL / SEG / SALE)', olds.join(', '), news.join(', '), `differs: ${diffs.join(', ')}`, null));
  }
  return out;
}

/** D8: dispatch (S1 SALE) without customer PO, or a PO different from the planning line's. */
export function d8(moves: MoveRow[], planPo: Map<string, string>): DiffRow[] {
  const norm = (s: string) => s.toUpperCase().replace(/\s+/g, '');
  const out: DiffRow[] = [];
  for (const m of moves) {
    if (m.purpose.toUpperCase().trim() !== 'SALE') continue;
    const po = m.partyPo.trim();
    const plan = planPo.get(m.planKey);
    let diff: string | null = null;
    if (!po || po === '0') diff = 'PO missing on dispatch';
    else if (plan === undefined) diff = 'planning line not found';
    else if (norm(plan) !== norm(po)) diff = 'different from planning PO';
    if (!diff) continue;
    out.push({ rule: 'D8', lgRowId: m.lgRowId, sourceCode: 'S1', entity: 'dispatch', entityKey: `S1 ID ${m.id}`, field: 'PARTY PO NO', oldValue: po || null, newValue: plan ?? null, diff, diffPct: null, refRows: 1, details: { planKey: m.planKey, qty: m.qty, kg: m.kg, date: m.date } });
  }
  return out;
}

/** D9: every spelling of a party that has more than one. */
export function d9(parties: { name: string; aliases: { alias: string; rows: number; sources: string[] }[] }[]): DiffRow[] {
  return parties
    .filter((p) => p.aliases.length > 1)
    .flatMap((p) =>
      p.aliases.map((a) => ({ rule: 'D9', lgRowId: null, sourceCode: a.sources.join(', '), entity: 'party', entityKey: p.name, field: `alias: ${a.alias}`, oldValue: a.alias, newValue: p.name, diff: a.alias === p.name ? 'master spelling' : 'alias', diffPct: null, refRows: a.rows })),
    );
}

/** D14: dispatched (S1 SALE pcs) above the planned requirement pcs of the line. */
export function d14(lines: PlanLine[], sums: Map<string, Record<string, number>>): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const sale = sums.get(l.key)?.SALE ?? 0;
    if (l.reqNos === null || sale <= l.reqNos) continue;
    out.push(planDiff('D14', l, 'dispatched pcs vs PRODUCTION REQUIREMENT_QTY_NOS', String(sale), String(l.reqNos), `+${fmt(sale - l.reqNos, 2)} pcs`, pctDiff(sale, l.reqNos)));
  }
  return out;
}

export const PROCESS_COLS = ['CUTTING', 'PUNCHING', 'BENDING', 'WELDING', 'NOTCHING', 'MARKING', 'THEAREDING', 'PACKING', 'DRILLING', 'HIT BENDING'];

/** D21: process qty above the requirement, or a later stage of the route ahead of an earlier one. */
export function d21(lines: PlanLine[]): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    if (l.reqNos === null) continue;
    for (const f of PROCESS_COLS) {
      const q = num(l.cells[f]);
      if (q !== null && q > l.reqNos) out.push(planDiff('D21', l, `${f} qty`, l.cells[f], `≤ ${l.reqNos}`, `qty > req by ${fmt(q - l.reqNos, 2)}`, pctDiff(q, l.reqNos)));
    }
    const route = String(l.cells['INVOLVE PROCESS'] ?? '')
      .toUpperCase()
      .split(/[,/]+/)
      .map((s) => s.trim().replace(/^THREADING$/, 'THEAREDING'))
      .filter((s) => PROCESS_COLS.includes(s));
    for (let i = 1; i < route.length; i++) {
      const prev = num(l.cells[route[i - 1]]) ?? 0;
      const cur = num(l.cells[route[i]]) ?? 0;
      if (cur > prev) out.push(planDiff('D21', l, `${route[i]} after ${route[i - 1]}`, `${route[i - 1]} ${prev}, ${route[i]} ${cur}`, `${route[i]} ≤ ${route[i - 1]}`, 'stage skipped / ahead of the route', null));
    }
  }
  return out;
}

/** D22: job returned late, or still open past its target date (as of the snapshot). */
export function d22(lines: PlanLine[], asOf: string): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const target = parseLegacyDate(l.cells['JOB RETURN TARGETE DATE']);
    if (!target) continue;
    const actual = parseLegacyDate(l.cells['ACTUAL JOB RETURN DATE']);
    if (actual && actual > target) out.push(planDiff('D22', l, 'job return', `target ${target}`, `returned ${actual}`, `late ${daysBetween(target, actual)} days`, null, { jobTo: l.cells['JOB ALLOCATED TO'] }));
    else if (!actual && target < asOf) out.push(planDiff('D22', l, 'job return', `target ${target}`, `open on ${asOf}`, `open ${daysBetween(target, asOf)} days past target`, null, { jobTo: l.cells['JOB ALLOCATED TO'] }));
  }
  return out;
}

/** D23: dispatched (S1 SALE) while the line has no DI received. */
export function d23(lines: PlanLine[], sums: Map<string, Record<string, number>>): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const sale = sums.get(l.key)?.SALE ?? 0;
    if (sale <= 0) continue;
    const di = String(l.cells['DI RECEIVED'] ?? '').trim().toUpperCase();
    if (di === 'Y' || di === 'YES') continue;
    out.push(planDiff('D23', l, 'DI RECEIVED', l.cells['DI RECEIVED'] || 'blank', `dispatched ${sale} pcs`, 'dispatch without DI', null, { inspectionOffer: l.cells['INSPECTION OFFER'] ?? null, inspectionDone: l.cells['INSPECTION DONE'] ?? null }));
  }
  return out;
}

/** Galvanising types in S4 GI TYPE (IS / CG / NON-IS); "Painted" has no zinc; anything else: finish not stated. */
export function finishOf(giType: string): 'GALVANISED' | 'PAINTED' | null {
  const g = giType.trim().toUpperCase();
  if (['IS', 'CG', 'NON-IS', 'NON IS'].includes(g)) return 'GALVANISED';
  if (g === 'PAINTED') return 'PAINTED';
  return null;
}

/** D24: estimated finish weight recomputed = req pcs x std unit wt x (1 + zinc %) (zinc only when galvanised). */
export function d24(lines: PlanLine[], items: Map<string, StdItem>, zincPct: number, tolPct: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const fin = finishOf(l.cells['GI TYPE'] ?? '');
    const std = items.get(l.itemKey)?.stdUnitWt ?? null;
    if (!fin || std === null || l.reqNos === null) continue;
    const want = l.reqNos * std * (fin === 'GALVANISED' ? 1 + zincPct / 100 : 1);
    const raw = l.cells['Estimeted_FINISH WEIGHT'] ?? '';
    const old = num(raw);
    const p = pctDiff(old, want);
    if (old !== null && p !== null && Math.abs(p) <= tolPct) continue;
    out.push(planDiff('D24', l, 'Estimeted_FINISH WEIGHT', raw || 'blank', fmt(want, 2), old === null ? 'recomputed (old not a number)' : `${p! > 0 ? '+' : ''}${p}%`, p, { finish: fin, zincPct: fin === 'GALVANISED' ? zincPct : 0, reqNos: l.reqNos, stdUnitWt: std }));
  }
  return out;
}

// ------------------------------------------------------------------ S5 RM indent (M03, 02-12-2026)

/** One line of the old RM indent sheet (S5 domestic / export tab). */
export interface IndentSheetLine {
  lgRowId: number;
  row: number;
  sourceTab: string;
  indentNo: string;
  sectionKey: string | null;
  sectionLabel: string;
  lengthMm: number | null;
  nos: number | null;
  /** Old kg/m as typed ("RM UNIT WEIGHT/MTR (KG)"). */
  kgmRaw: string;
  /** Old order kg ("RM ORDER QTY(KG)" / "RM ORDER QTY(N)KG"). */
  kgRaw: string;
}

const indentDiff = (rule: string, l: IndentSheetLine, field: string, oldValue: string, newValue: string | null, p: number | null, details: Record<string, unknown> = {}): DiffRow => ({
  rule,
  lgRowId: l.lgRowId,
  sourceCode: 'S5',
  entity: 'indent_line',
  entityKey: `${l.indentNo || '(no indent no)'}|${l.sectionLabel}|${l.lengthMm ?? ''}|row ${l.row}`,
  field,
  oldValue,
  newValue,
  diff: p === null ? null : `${p > 0 ? '+' : ''}${p}%`,
  diffPct: p,
  refRows: 1,
  details: { tab: l.sourceTab, indentNo: l.indentNo, section: l.sectionLabel, lengthMm: l.lengthMm, nos: l.nos, ...details },
});

/** D17 (M03 weight difference rule): indent kg/m vs the IS kg/m of the section master, flagged above tolPct. */
export function d17(lines: IndentSheetLine[], kgm: Map<string, number>, tolPct: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const std = l.sectionKey ? kgm.get(l.sectionKey) : undefined;
    const old = num(l.kgmRaw);
    if (!std || old === null || old === 0) continue;
    const p = pctDiff(old, std);
    if (p === null || Math.abs(p) <= tolPct) continue;
    out.push(indentDiff('D17', l, 'RM UNIT WEIGHT/MTR (KG)', l.kgmRaw, fmt(std), p));
  }
  return out;
}

/** D18: indent order kg vs nos x length x IS kg/m, flagged above tolPct. */
export function d18(lines: IndentSheetLine[], kgm: Map<string, number>, tolPct: number): DiffRow[] {
  const out: DiffRow[] = [];
  for (const l of lines) {
    const std = l.sectionKey ? kgm.get(l.sectionKey) : undefined;
    const old = num(l.kgRaw);
    if (!std || old === null || old === 0 || !l.nos || !l.lengthMm) continue;
    const calc = (l.nos * l.lengthMm * std) / 1000;
    const p = pctDiff(old, calc);
    if (p === null || Math.abs(p) <= tolPct) continue;
    out.push(indentDiff('D18', l, 'RM ORDER QTY (KG)', l.kgRaw, fmt(calc, 2), p, { kgPerM: std }));
  }
  return out;
}

/** Summary of the D17 check: lines compared (section and kg/m known) vs lines off by more than tolPct. */
export function d17Summary(lines: IndentSheetLine[], kgm: Map<string, number>, tolPct: number) {
  const compared = lines.filter((l) => l.sectionKey && kgm.get(l.sectionKey) && num(l.kgmRaw)).length;
  return { compared, flagged: d17(lines, kgm, tolPct).length };
}
