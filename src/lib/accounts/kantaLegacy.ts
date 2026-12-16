// Kanta (weighbridge) weights of old movements against their documents (Puja 16-12-2026: "actual weights as per kanta
// slip so that we can counter the contractor's bills"). File = one row per slip + document; a slip shared by several
// documents is split on the document kg, a document weighed in several trips adds its slips up. Pure; tests in
// tests/kantaLegacy.test.ts.
import { fileDate } from './jwLegacyFile';
import type { Move } from './jwLegacyMatch';

/** GALV_OUT = black sent, GALV_IN = back from the galvaniser (its bill no.); the rest is shown, never a job-work move. */
export const KANTA_FLOWS = ['GALV_OUT', 'GALV_IN', 'ZINC_OUT', 'PURCHASE', 'SALE', 'SCRAP_SALE'] as const;
export type KantaFlow = (typeof KANTA_FLOWS)[number];
export const KANTA_FLOW_LABEL: Record<KantaFlow, string> = { GALV_OUT: 'Out to galvaniser', GALV_IN: 'In from galvaniser', ZINC_OUT: 'Zinc to galvaniser', PURCHASE: 'Purchase in', SALE: 'Dispatch', SCRAP_SALE: 'Scrap sale' };

export interface KantaLine {
  slipNo: string;
  docNo: string;
  flow: KantaFlow;
  party: string;
  vehicleNo: string | null;
  weighDate: string | null;
  grossKg: number | null;
  tareKg: number | null;
  slipNetKg: number;
  /** Share of this document in the slip's net weight. */
  kg: number;
  docDate: string;
  docKg: number | null;
  description: string | null;
  remarks: string | null;
}

const r3 = (n: number) => Math.round(n * 1000) / 1000;
const head = (v: unknown) => String(v ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');
const txt = (v: unknown) => String(v ?? '').replace(/\s+/g, ' ').trim();
const num = (v: unknown): number | null => {
  const t = String(v ?? '').replace(/[,\s]/g, '');
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
/** Document no. as compared: letters and digits only. */
export const docKey = (s: string | null | undefined) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');

const COLS = { slipNo: 'SLIPNO', flow: 'FLOW', party: 'PARTY', docNo: 'DOCNO', docDate: 'DOCDATE', docKg: 'DOCKG', vehicleNo: 'VEHICLENO', weighDate: 'WEIGHDATE', grossKg: 'GROSSKG', tareKg: 'TAREKG', slipNetKg: 'NETKG', description: 'DESCRIPTION', remarks: 'REMARKS' } as const;
const MUST = ['slipNo', 'flow', 'party', 'docNo', 'docDate', 'slipNetKg'] as const;

/** Rows of the sheet (first row = headers) → lines + skipped rows with the reason. */
export function readKantaRows(rows: unknown[][]): { lines: KantaLine[]; skipped: { rowNo: number; why: string }[] } {
  const h = (rows[0] ?? []).map(head);
  const at = Object.fromEntries(Object.entries(COLS).map(([k, v]) => [k, h.indexOf(v)])) as Record<keyof typeof COLS, number>;
  const missing = MUST.filter((k) => at[k] < 0);
  if (missing.length) throw new Error(`Columns missing in the kanta file: ${missing.map((k) => COLS[k]).join(', ')}`);
  const lines: KantaLine[] = [];
  const skipped: { rowNo: number; why: string }[] = [];
  const seen = new Set<string>();
  rows.slice(1).forEach((r, i) => {
    const rowNo = i + 2;
    const get = (k: keyof typeof COLS) => (at[k] < 0 ? null : r[at[k]]);
    if (!r.some((x) => txt(x))) return;
    const slipNo = txt(get('slipNo')).replace(/^0+/, '');
    const docNo = txt(get('docNo'));
    const flow = txt(get('flow')).toUpperCase() as KantaFlow;
    const docDate = fileDate(get('docDate'));
    const net = num(get('slipNetKg'));
    const [gross, tare] = [num(get('grossKg')), num(get('tareKg'))];
    const why = !slipNo || !docNo || !txt(get('party')) ? 'Slip no., document no. or party missing'
      : !KANTA_FLOWS.includes(flow) ? `Flow not known (${KANTA_FLOWS.join(' / ')})`
      : !docDate ? 'Document date not readable'
      : !net ? 'No net weight'
      : gross !== null && tare !== null && Math.abs(gross - tare - net) > 0.5 ? `Gross ${gross} − tare ${tare} is not the net ${net}`
      : seen.has(`${slipNo}|${docKey(docNo)}`) ? 'Same slip + document twice'
      : null;
    if (why) return void skipped.push({ rowNo, why });
    seen.add(`${slipNo}|${docKey(docNo)}`);
    lines.push({ slipNo, docNo, flow, party: txt(get('party')), vehicleNo: txt(get('vehicleNo')) || null, weighDate: fileDate(get('weighDate')), grossKg: gross, tareKg: tare, slipNetKg: net!, kg: net!, docDate: docDate!, docKg: num(get('docKg')), description: txt(get('description')) || null, remarks: txt(get('remarks')) || null });
  });
  return splitShared(lines, skipped);
}

/** A slip with several documents: net split on the document kg; without every document kg it cannot be split. */
function splitShared(lines: KantaLine[], skipped: { rowNo: number; why: string }[]) {
  const bySlip = new Map<string, KantaLine[]>();
  for (const l of lines) bySlip.set(l.slipNo, [...(bySlip.get(l.slipNo) ?? []), l]);
  const out: KantaLine[] = [];
  for (const [slip, ls] of bySlip) {
    if (ls.length === 1) {
      out.push(ls[0]);
      continue;
    }
    const total = ls.reduce((a, l) => a + (l.docKg ?? 0), 0);
    if (ls.some((l) => !l.docKg) || new Set(ls.map((l) => l.slipNetKg)).size > 1) {
      skipped.push({ rowNo: 0, why: `Slip ${slip}: shared by ${ls.length} documents, but a document kg is missing or the net differs – not split` });
      continue;
    }
    let left = ls[0].slipNetKg;
    ls.forEach((l, i) => {
      const kg = i === ls.length - 1 ? r3(left) : r3((ls[0].slipNetKg * l.docKg!) / total);
      left -= kg;
      out.push({ ...l, kg });
    });
  }
  return { lines: out, skipped };
}

export interface KantaDoc {
  id: number;
  docNo: string;
  flow: KantaFlow;
  party: string;
  partyId: number | null;
  docDate: string;
  docKg: number | null;
  kg: number;
  slips: string[];
  vehicles: string[];
}

/** Lines → documents (a document weighed in several trips = the sum of its slips). */
export function kantaDocs(lines: (KantaLine & { id: number; partyId: number | null })[]): KantaDoc[] {
  const by = new Map<string, KantaDoc>();
  for (const l of lines) {
    const k = `${l.flow}|${docKey(l.party)}|${docKey(l.docNo)}`;
    const d = by.get(k);
    if (!d) by.set(k, { id: l.id, docNo: l.docNo, flow: l.flow, party: l.party, partyId: l.partyId, docDate: l.docDate, docKg: l.docKg, kg: l.kg, slips: [l.slipNo], vehicles: l.vehicleNo ? [l.vehicleNo] : [] });
    else {
      d.id = Math.min(d.id, l.id);
      d.kg = r3(d.kg + l.kg);
      d.slips.push(l.slipNo);
      if (l.vehicleNo && !d.vehicles.includes(l.vehicleNo)) d.vehicles.push(l.vehicleNo);
    }
  }
  return [...by.values()];
}

/** Job-work movements of the documents (steel only – zinc, purchases and sales are never a job-work movement). */
export const kantaMoves = (docs: KantaDoc[]): Move[] =>
  docs
    .filter((d) => d.flow === 'GALV_OUT' || d.flow === 'GALV_IN')
    .map((d) => ({ id: `KANTA:${d.id}`, source: 'KANTA' as const, dir: d.flow === 'GALV_OUT' ? ('OUT' as const) : ('IN' as const), date: d.docDate, partyId: d.partyId, party: d.party, kg: d.kg, challanNo: d.docNo, kind: 'GALV' as const, docKg: d.docKg }));

/** The kanta receipt of a bill: the galvaniser's bill no. on the slip list = the Tally bill no., same party. */
export function kantaForBill(billNo: string, moves: Move[], partyOk: (m: Move) => boolean): Move | null {
  const k = docKey(billNo);
  if (!k) return null;
  return moves.find((m) => m.source === 'KANTA' && m.dir === 'IN' && docKey(m.challanNo) === k && partyOk(m)) ?? null;
}
