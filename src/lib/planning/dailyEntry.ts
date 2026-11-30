// Daily production entry on the phone (Puja 30-11, items 10 + 6). Pure helpers, unit-tested in
// tests/dailyEntry.test.ts.
//
// Basis of an entry, in order:
//  PLAN   the order has cutting-plan job lines of the section + length needing the operation:
//         the existing auto-map (src/lib/planning/autoMap.ts) splits the pieces over them.
//  BOM    no plan line, but the order's BOM has marks of that section + length: the pieces are split
//         over those BOM lines in BOM order (balance = BOM qty less pieces already entered).
//  MANUAL the order's BOM is not loaded yet: Satya types the mark no. and length; the entry is
//         "Manual – to be mapped" and is mapped when the BOM is loaded (or with "Map now").

import type { MapCandidate } from './autoMap';

export const ENTRY_SOURCES = ['OLD_STOCK', 'NEW_BAR'] as const;
export type EntrySource = (typeof ENTRY_SOURCES)[number];
export const SOURCE_LABELS: Record<EntrySource, string> = { OLD_STOCK: 'Old stock line', NEW_BAR: 'New material bar' };
export const isEntrySource = (v: unknown): v is EntrySource => typeof v === 'string' && (ENTRY_SOURCES as readonly string[]).includes(v);

export const MANUAL_LABEL = 'Manual – to be mapped';

export const normMarkNo = (v: unknown) => String(v ?? '').trim().toUpperCase().replace(/\s+/g, '');

export interface BomLine {
  id: number;
  markNo: string;
  description: string | null;
  sectionKey: string | null;
  section: string | null;
  lengthMm: number | null;
  qty: number;
  kgPerM: number | null;
  unitWtKg: number | null;
  drawingNo: string | null;
  boughtOut: boolean;
}

export interface ManualMatch {
  line: BomLine | null;
  note: string;
}

/**
 * The BOM line a manual entry (typed mark + length) belongs to. Exact mark first; else a unique
 * BOM mark ending in "-<typed>" (assembly prefix, e.g. typed "42" -> "4P-42"). The length must
 * match the BOM line (±1 mm). Bought-out lines are never matched.
 */
export function matchManual(markNo: string, lengthMm: number, lines: BomLine[]): ManualMatch {
  const m = normMarkNo(markNo);
  if (!m) return { line: null, note: 'No mark no. typed.' };
  const fab = lines.filter((l) => !l.boughtOut);
  let hits = fab.filter((l) => normMarkNo(l.markNo) === m);
  if (!hits.length) hits = fab.filter((l) => normMarkNo(l.markNo).endsWith(`-${m}`));
  if (!hits.length) return { line: null, note: `Mark ${m} is not in the BOM.` };
  const sameLen = hits.filter((l) => l.lengthMm !== null && Math.abs(l.lengthMm - lengthMm) <= 1);
  if (sameLen.length === 1) return { line: sameLen[0], note: `Mapped to BOM mark ${sameLen[0].markNo}.` };
  if (sameLen.length > 1) return { line: null, note: `Mark ${m} at ${lengthMm} mm matches ${sameLen.length} BOM lines (${sameLen.map((l) => l.markNo).join(', ')}) – map by hand.` };
  return { line: null, note: `Mark ${m}: BOM length ${[...new Set(hits.map((l) => l.lengthMm))].join(' / ')} mm, entry ${lengthMm} mm – check the mark / length.` };
}

/** BOM lines of a section + length as auto-map candidates (synthetic id = -BOM line id). */
export function bomCandidates(
  lines: BomLine[],
  sectionKey: string,
  lengthMm: number,
  doneByMark: Map<string, number>,
  order: { orderId: number; poNumber: string; client: string | null; projectRef: string | null; state: string | null; deliveryDue: string | null },
): MapCandidate[] {
  const left = new Map(doneByMark);
  return lines
    .filter((l) => !l.boughtOut && l.sectionKey === sectionKey && l.lengthMm === lengthMm)
    .map((l, i) => {
      const k = normMarkNo(l.markNo);
      const done = Math.min(left.get(k) ?? 0, Math.floor(l.qty));
      left.set(k, (left.get(k) ?? 0) - done);
      return {
        jobLineId: -l.id,
        // Position in the BOM: the plan-priority sort keeps BOM order.
        jobId: i + 1,
        jobNo: 'BOM',
        orderId: order.orderId,
        poNumber: order.poNumber,
        client: order.client,
        projectRef: order.projectRef,
        state: order.state,
        markNo: l.markNo,
        memberName: l.description,
        drawingNo: l.drawingNo,
        drawingRev: null,
        sectionKey,
        lengthMm,
        pending: Math.max(0, Math.floor(l.qty) - done),
        cardStartedAt: null,
        cardNo: null,
        deliveryDue: order.deliveryDue,
        holdReason: null,
      };
    });
}

/** Unit weight kg of one piece: BOM unit weight, else length x kg/m. */
export function unitWeightKg(lengthMm: number, kgPerM: number | null, bomUnitWt: number | null = null): number | null {
  if (bomUnitWt !== null && bomUnitWt > 0) return Math.round(bomUnitWt * 1000) / 1000;
  if (kgPerM === null) return null;
  return Math.round(lengthMm * kgPerM) / 1000;
}

export interface MachineDayRow {
  date: string;
  machineCode: string;
  pieces: number;
  kg: number | null;
}

/** Total pieces and MT per machine per day (rows sorted by date desc, then machine). */
export function machineDayTotals(rows: MachineDayRow[]): { date: string; machineCode: string; entries: number; pieces: number; mt: number; kgMissing: boolean }[] {
  const by = new Map<string, { date: string; machineCode: string; entries: number; pieces: number; kg: number; kgMissing: boolean }>();
  for (const r of rows) {
    const k = `${r.date}|${r.machineCode}`;
    const t = by.get(k) ?? { date: r.date, machineCode: r.machineCode, entries: 0, pieces: 0, kg: 0, kgMissing: false };
    t.entries += 1;
    t.pieces += r.pieces;
    if (r.kg === null) t.kgMissing = true;
    else t.kg += r.kg;
    by.set(k, t);
  }
  return [...by.values()]
    .sort((a, b) => b.date.localeCompare(a.date) || a.machineCode.localeCompare(b.machineCode))
    .map(({ kg, ...t }) => ({ ...t, mt: Math.round(kg) / 1000 }));
}

export interface MarkProgressRow {
  markNo: string;
  sectionKey: string | null;
  lengthMm: number | null;
  required: number;
  done: number;
  pending: number;
  manual: number;
}

/**
 * Done vs pending per mark: BOM qty, pieces entered for the operation (mapped), and pieces typed
 * manually against the mark that still wait for mapping (not counted as done).
 */
export function markProgress(lines: BomLine[], doneByMark: Map<string, number>, manualByMark: Map<string, number>): MarkProgressRow[] {
  const out = new Map<string, MarkProgressRow>();
  for (const l of lines) {
    if (l.boughtOut) continue;
    const k = normMarkNo(l.markNo);
    const r = out.get(k) ?? { markNo: l.markNo, sectionKey: l.sectionKey, lengthMm: l.lengthMm, required: 0, done: 0, pending: 0, manual: 0 };
    r.required += Math.floor(l.qty);
    out.set(k, r);
  }
  for (const r of out.values()) {
    const k = normMarkNo(r.markNo);
    r.done = doneByMark.get(k) ?? 0;
    r.pending = Math.max(0, r.required - r.done);
    r.manual = manualByMark.get(k) ?? 0;
  }
  return [...out.values()];
}
