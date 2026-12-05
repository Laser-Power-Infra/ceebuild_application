// M14 (Puja 28-11): Samrat's planning register "CEEBUILD ORDER TO EXECUTION" / BOM AGAINST PLANING
// -> app records. Pure (no DB): the importer (scripts/m14_import_register_2811.ts) reads the sheet
// snapshot, calls transformRegister() and writes the result. Cleaning rules from Puja's mail:
// - blank formula rows (no PO, planning no or mark) are skipped;
// - a cell with several POs becomes one record per PO; the qty is split only when the sheet says how
//   (e.g. "Rangia RDSS: 45 Sets, Cachar RDSS: 20 Sets, Badarpur RDSS: 100 Sets."), else it is kept as
//   the combined qty and flagged QTY_SPLIT_UNCLEAR for Samrat;
// - #N/A / #REF! cells are "To be confirmed" (tbcFields), never zero;
// - done / balance columns (FINAL SFG_DONE, BAL TO ..., WIP_SFG) are not imported: the app computes them.

export const REGISTER_SOURCE = 'REGISTER_2811';

/** 0-based column positions in the 113-column sheet (header row 3). */
export const COL = {
  po: 2, poDate: 3, partyItemCode: 4, partyItem: 5, uom: 6, poQty: 7, tallyOrderNo: 8, tallyItem: 9,
  project: 10, party: 11, workType: 12, mcNo: 13, mcDate: 14, mcQty: 15, planningNo: 16, planningDate: 17,
  planningQty: 18, bomSlNo: 19, delAddress: 20, giType: 21, setNo: 22, itemDescription: 23,
  memberDescription: 24, markNo: 25, rmType: 26, section: 27, lengthMm: 28, unitWtKg: 29, cuttingLengthMm: 30,
  prodUnitWtKg: 31, rmIndentWtKg: 32, qtyPerSet: 33, setsRequired: 34, reqNos: 35, reqKg: 36,
  finalSfgStage: 37, finalFgStage: 38, involveProcess: 39, anlParty: 40, giParty: 41, indentNo: 42,
  rmOrderLengthMm: 43, rmKgPerM: 44, rmOrderQty: 45, rmReceivedLength: 46, rmReceivedQty: 47,
  jobAllocatedDate: 57, jobAllocatedTo: 58, jobTargetDate: 59, jobActualReturnDate: 60,
  drawingPrint: 104, drawingAttachment: 105, actualFinishWt: 106, estFinishWt: 107, requireDate: 108,
  rmKgPerMIs: 109, inspectionOffer: 110, inspectionDone: 111, diReceived: 112,
} as const;

/** Done per process: [nos column, kg column]. */
const PROCESS_COLS: [string, number, number | null][] = [
  ['CUTTING', 63, 90], ['PUNCHING', 64, 91], ['BENDING', 65, 92], ['WELDING', 66, 93], ['NOTCHING', 67, 94],
  ['MARKING', 68, 95], ['THREADING', 69, 96], ['PACKING', 70, 97], ['DRILLING', 77, null], ['HIT_BENDING', 78, null],
  ['SEGREGATION', 75, 102], ['READY_FOR_SALE', 54, 87], ['SALE', 76, 103],
];
const JOBWORK_COLS: [string, number, number][] = [['ANL_OUT', 71, 98], ['ANL_IN', 72, 99], ['GAL_OUT', 73, 100], ['GAL_IN', 74, 101]];
/** Status block AZ..CZ (+ estimated finish weight): an error cell there is "To be confirmed". */
const STATUS_FIRST = 48;
const STATUS_LAST = 103;

export type Cell = string | null | undefined;
export const TBC = 'TBC' as const;
export type Qty = { nos: number | null | typeof TBC; kg: number | null | typeof TBC };

const ERR = /^#(N\/A|REF!|VALUE!|DIV\/0!|NAME\?|ERROR!|NUM!)/i;
export const isErr = (v: Cell) => ERR.test(String(v ?? '').trim());

export function str(v: Cell): string | null {
  const s = String(v ?? '').replace(/\s+/g, ' ').trim();
  return s && !isErr(s) ? s : null;
}
export function num(v: Cell): number | null {
  const s = String(v ?? '').replace(/,/g, '').trim();
  if (!s || s === '-' || isErr(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}
const MON: Record<string, number> = { JAN: 0, FEB: 1, MAR: 2, APR: 3, MAY: 4, JUN: 5, JUL: 6, AUG: 7, SEP: 8, OCT: 9, NOV: 10, DEC: 11 };
/** "2-Jun-2025", "02-06-2025", "2025-06-02" -> "2025-06-02"; anything else -> null. */
export function date(v: Cell): string | null {
  const s = String(v ?? '').trim();
  let m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{2,4})$/);
  const iso = (y: number, mo: number, d: number) => {
    const t = new Date(Date.UTC(y, mo, d));
    return t.getUTCMonth() === mo ? t.toISOString().slice(0, 10) : null;
  };
  if (m && MON[m[2].toUpperCase()] !== undefined) return iso(m[3].length === 2 ? 2000 + +m[3] : +m[3], MON[m[2].toUpperCase()], +m[1]);
  m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/);
  if (m) return iso(+m[3], +m[2] - 1, +m[1]);
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return iso(+m[1], +m[2] - 1, +m[3]);
  return null;
}

/** Client master names (Puja: normalise PARTY NAME to the master name). */
export function normaliseParty(raw: Cell): string | null {
  const s = str(raw);
  if (!s) return null;
  if (/LASER\s*POWER/i.test(s)) return 'Laser Power & Infra Limited';
  if (/UNIVERSAL\s*MEP|UMPESL/i.test(s)) return 'Universal MEP Projects & Engineering Services Limited';
  if (/LANARSY/i.test(s)) return 'Lanarsy Infra Limited';
  if (/K\.?\s*G\.?\s*N\.?\s*TRADING/i.test(s)) return 'KGN Trading';
  return s.replace(/^M\/S\.?\s*/i, '');
}

const STATE_RULES: [RegExp, string][] = [
  [/EXPORT/i, 'Export'],
  [/RISHIKESH|UTTARAKHAND|UPCL/i, 'Uttarakhand'],
  [/NOIDA|PVVNL|KANPUR|UTTAR PRADESH/i, 'Uttar Pradesh'],
  [/DHANBAD|CHATRA|JHARIA|JHARKHAND/i, 'Jharkhand'],
  [/SASARAM|SBPDCL|NBPDCL|BIHAR/i, 'Bihar'],
  [/NADIA|HOWRAH|MIDNAPUR|WBSEDCL|WEST BENGAL/i, 'West Bengal'],
  [/ASSAM|AIIB|BADARPUR|CACHAR|RANGIA|MORIGAON|LAKHIMPUR|BONGAIGAON|NAGAON|BARPETA/i, 'Assam'],
];
/** State from the project, then the delivery address. */
export function deriveState(...texts: Cell[]): string | null {
  for (const t of texts) {
    const s = str(t);
    if (!s) continue;
    for (const [re, st] of STATE_RULES) if (re.test(s)) return st;
  }
  return null;
}

/** "BW25Y-00006 (RDSS NADIA PK-29, West Bengal)" for Laser POs; others just the PO. */
export function poLabel(po: string, client: string | null, project: string | null, state: string | null): string {
  if (!client || !/^Laser Power/i.test(client)) return po;
  const inner = [project, state].filter(Boolean).join(', ');
  return inner ? `${po} (${inner})` : po;
}

const PO_CODE = /^[A-Z0-9]{4,8}-\d{3,5}$/i;
/** PO numbers in a cell: several only when every token is a PO code ("NC26Y-00008/NC26Y-00016"). */
export function splitPoCell(raw: Cell): string[] {
  const s = String(raw ?? '').trim();
  if (!s) return [];
  const tokens = s.split(/[\n@/]+/).map((t) => t.trim()).filter(Boolean);
  if (tokens.length > 1 && tokens.every((t) => PO_CODE.test(t))) return [...new Set(tokens.map((t) => t.toUpperCase()))];
  return [s.replace(/\s+/g, ' ')];
}
/** The PO ref is not a PO number (a mail, a stock note, two numbers in one ref ...). */
export const poRefNotPo = (po: string) => /@|<|MAIL|SHORT ?LISTED|PLANING|STOCK|,/i.test(po);
/** Match key for orders.po_number. */
export const poKey = (po: string) => po.toUpperCase().replace(/\s+/g, '');
export const markKey = (m: string | null | undefined) => (m ?? '').toUpperCase().replace(/[\s.]/g, '');

const ROUTE_WORDS: [RegExp, string][] = [
  [/^HIT ?BEND/, 'HIT_BENDING'],
  [/^CUT/, 'CUTTING'], [/^PUNCH/, 'PUNCHING'], [/^(BEND|BEDING)/, 'BENDING'], [/^WELD/, 'WELDING'], [/^NOTCH/, 'NOTCHING'],
  [/^(MARK|STAMP)/, 'MARKING'], [/^(THREAD|THEARED)/, 'THREADING'], [/^DRILL/, 'DRILLING'], [/^PACK/, 'PACKING'],
  [/^(ANL|ANIL|ANNEAL|HT$|HEAT)/, 'ANNEALING'], [/^(GAL|GI$)/, 'GALVANISING'], [/^SEGREG/, 'SEGREGATION'], [/^SALE/, 'SALE'],
  [/^(BROUGHT ?OUT|BOUGHT ?OUT)/, 'BOUGHT_OUT'],
];
/** INVOLVE PROCESS -> ordered steps ("Cut, Punch, Stamp, Bend, HT & Galv." -> CUTTING ... GALVANISING). */
export function parseRoute(raw: Cell): string[] {
  const s = str(raw);
  if (!s) return [];
  const out: string[] = [];
  for (const tok of s.toUpperCase().replace(/ANNEALINGGAL/g, 'ANNEALING,GAL').split(/[,&+]|\bAND\b/)) {
    const t = tok.replace(/\./g, '').trim();
    if (!t) continue;
    const hit = ROUTE_WORDS.find(([re]) => re.test(t));
    const step = hit ? hit[1] : t.replace(/\s+/g, '_');
    if (!out.includes(step)) out.push(step);
  }
  return out;
}

export type IndentKind = 'INDENT' | 'FROM_STOCK' | 'OTHER' | 'NONE';
/** INDENT NO: "CIND158/25-26" = indent; "OLD STOCK", "OLD STOCK-65X5", "GI STOCK", "USE FG FROM ..." = from stock. */
export function classifyIndent(raw: Cell): { kind: IndentKind; indentNo: string | null; note: string | null } {
  const s = str(raw);
  if (!s) return { kind: 'NONE', indentNo: null, note: null };
  const m = s.match(/^(CIND\s*\d+[A-Z]?\/\d{2}-\d{2})\s*(.*)$/i);
  if (m) return { kind: 'INDENT', indentNo: m[1].replace(/\s+/g, '').toUpperCase(), note: m[2].replace(/^[(\s]+|[)\s]+$/g, '') || null };
  if (/STOCK|OLD[ _]RM|SCRAP|\bFG\b/i.test(s)) return { kind: 'FROM_STOCK', indentNo: null, note: s };
  return { kind: 'OTHER', indentNo: null, note: s };
}

/** Y / INSP NOT REQUIRED / blank; anything else is "To be confirmed". */
export function yesNo(v: Cell): string | null {
  const s = String(v ?? '').trim();
  if (!s) return null;
  if (/^(Y|YES|DONE)$/i.test(s)) return 'YES';
  if (/NOT REQUIRED/i.test(s)) return 'NOT_REQUIRED';
  return TBC;
}

/** "Rangia RDSS: 45 Sets, Cachar RDSS: 20 Sets, Badarpur RDSS: 100 Sets." -> [{name, sets}]. */
export function parseSetSplit(raw: Cell): { name: string; sets: number }[] {
  const out: { name: string; sets: number }[] = [];
  for (const m of String(raw ?? '').matchAll(/([A-Za-z][A-Za-z .]*?)\s*:\s*(\d+(?:\.\d+)?)\s*sets?/gi)) out.push({ name: m[1].trim(), sets: Number(m[2]) });
  return out;
}

export interface RegisterLot {
  planningNo: string;
  poNumber: string;
  planningDate: string | null;
  planningQty: number | null;
  uom: string | null;
  poQty: number | null;
  mcNo: string | null;
  mcDate: string | null;
  mcQty: number | null;
  requireDate: string | null;
  client: string | null;
  project: string | null;
  state: string | null;
  splitUnclear: boolean;
}

export interface RegisterRecord {
  rowKey: string;
  sheetRow: number;
  poNumber: string;
  poNumberRaw: string;
  splitIndex: number;
  splitCount: number;
  lot: RegisterLot;
  poDate: string | null;
  partyItemCode: string | null;
  partyItem: string | null;
  tallyOrderNo: string | null;
  tallyItem: string | null;
  client: string | null;
  clientRaw: string | null;
  project: string | null;
  state: string | null;
  workType: string | null;
  delAddress: string | null;
  giType: string | null;
  setNo: string | null;
  bomSlNo: string | null;
  itemDescription: string | null;
  memberDescription: string | null;
  markNo: string | null;
  rmType: string | null;
  section: string | null;
  lengthMm: number | null;
  unitWtKg: number | null;
  cuttingLengthMm: number | null;
  prodUnitWtKg: number | null;
  rmIndentWtKg: number | null;
  qtyPerSet: number | null;
  setsRequired: number | null;
  reqNos: number | null;
  reqKg: number | null;
  combinedReqNos: number | null;
  combinedReqKg: number | null;
  route: string[];
  routeRaw: string | null;
  finalSfgStage: string | null;
  finalFgStage: string | null;
  anlParty: string | null;
  giParty: string | null;
  indentKind: IndentKind;
  indentNo: string | null;
  indentNote: string | null;
  rmOrderLengthMm: number | null;
  rmKgPerM: number | null;
  rmOrderQty: number | null;
  rmReceivedLength: number | null;
  rmReceivedQty: number | null;
  rmKgPerMIs: number | null;
  kgmDiffPct: number | null;
  jobAllocatedDate: string | null;
  jobAllocatedTo: string | null;
  jobTargetDate: string | null;
  jobActualReturnDate: string | null;
  processDone: Record<string, Qty>;
  jobWork: Record<string, Qty>;
  inspectionOffer: string | null;
  inspectionDone: string | null;
  diReceived: string | null;
  drawingUrl: string | null;
  actualFinishWtKg: number | null;
  estFinishWtKg: number | null;
  flags: string[];
  tbcFields: string[];
  raw: Record<string, string>;
}

export interface RegisterReject {
  sheetRow: number;
  reason: string;
  poNumberRaw: string;
  markNo: string | null;
  planningNo: string | null;
}

export interface RegisterResult {
  sheetRows: number;
  blankRows: number;
  records: RegisterRecord[];
  rejected: RegisterReject[];
  /** Sheet rows whose PO cell held several POs. */
  multiPoRows: number;
}

/** kg/m differs from the IS kg/m by more than this (rounding of unit wt to 3 decimals stays inside). */
export const KGM_IS_TOLERANCE = 0.01;
const r3 = (n: number) => Math.round(n * 1000) / 1000;

const qty = (v: Cell): number | null | typeof TBC => (isErr(v) ? TBC : num(v));

/**
 * Sheet rows -> records. `rows` are the raw cell arrays (strings), `firstRow` the sheet row number of
 * rows[0] (4 for the snapshot: three header rows). `header` names the raw cells kept on each record.
 */
export function transformRegister(rows: { row: number; values: Cell[] }[], header: string[]): RegisterResult {
  const records: RegisterRecord[] = [];
  const rejected: RegisterReject[] = [];
  let blankRows = 0;
  let multiPoRows = 0;
  const keyCount = new Map<string, number>();
  const seenContent = new Map<string, number>();

  for (const { row, values: v } of rows) {
    const poRaw = String(v[COL.po] ?? '').trim();
    const planningNo = str(v[COL.planningNo]);
    const mark = str(v[COL.markNo]);
    if (!poRaw && !planningNo && !mark) {
      blankRows++;
      continue;
    }
    if (!poRaw || !planningNo) {
      rejected.push({ sheetRow: row, reason: !poRaw ? 'No PO no / planning no (row only partly filled, MC yet to receive)' : 'No planning no', poNumberRaw: poRaw, markNo: mark, planningNo });
      continue;
    }

    // An exact copy of an earlier row (same cells up to the RM columns) is a duplicate, not a second lot.
    const content = JSON.stringify(v.slice(0, 48).map((x) => String(x ?? '').trim()));
    if (seenContent.has(content)) {
      rejected.push({ sheetRow: row, reason: `Duplicate of sheet row ${seenContent.get(content)} (same planning, PO, mark and values)`, poNumberRaw: poRaw, markNo: mark, planningNo });
      continue;
    }
    seenContent.set(content, row);

    const raw: Record<string, string> = {};
    v.forEach((x, i) => {
      if (x !== null && x !== undefined && String(x) !== '') raw[`${i}:${header[i] ?? ''}`] = String(x);
    });

    // "To be confirmed": error cells in the status block and the estimated finish weight.
    const tbc = new Set<string>();
    for (let i = STATUS_FIRST; i <= STATUS_LAST; i++) if (isErr(v[i])) tbc.add(`${header[i]}${i >= 79 ? ' (kg)' : ''}`);
    if (isErr(v[COL.estFinishWt])) tbc.add('Estimated finish weight');
    if (isErr(v[COL.actualFinishWt])) tbc.add('Actual finish weight');

    const pos = splitPoCell(poRaw);
    if (pos.length > 1) multiPoRows++;
    const projects = (str(v[COL.project]) ? String(v[COL.project]).split(/\n|\//).map((s) => s.trim()).filter(Boolean) : []);
    const mcRaw = str(v[COL.mcNo]);
    const mcs = pos.length > 1 && v[COL.mcNo] ? String(v[COL.mcNo]).split(/[\n@/]+/).map((s) => s.trim()).filter(Boolean) : [];

    // Qty split: only when the sheet states the sets per project and they add up.
    const setsTotal = num(v[COL.setsRequired]);
    let shares: number[] | null = pos.length === 1 ? [1] : null;
    let shareSets: (number | null)[] = pos.map(() => null);
    if (pos.length > 1) {
      const split = parseSetSplit(v[COL.delAddress]);
      if (split.length === pos.length && projects.length === pos.length && setsTotal) {
        const sets = projects.map((p) => split.find((s) => p.toUpperCase().includes(s.name.split(/\s+/)[0].toUpperCase()))?.sets ?? null);
        const sum = sets.reduce<number>((a, b) => a + (b ?? 0), 0);
        if (sets.every((s) => s !== null) && Math.abs(sum - setsTotal) < 1e-6) {
          shares = sets.map((s) => (s as number) / setsTotal);
          shareSets = sets;
        }
      }
    }

    const lengthMm = num(v[COL.lengthMm]);
    const unitWtKg = num(v[COL.unitWtKg]);
    const rmKgPerM = num(v[COL.rmKgPerM]);
    const rmKgPerMIs = num(v[COL.rmKgPerMIs]);
    const usedKgm = rmKgPerM ?? (unitWtKg !== null && lengthMm ? (unitWtKg * 1000) / lengthMm : null);
    const kgmDiffPct = usedKgm !== null && rmKgPerMIs ? Math.round(((usedKgm - rmKgPerMIs) / rmKgPerMIs) * 10000) / 100 : null;
    const reqNos = num(v[COL.reqNos]);
    const reqKg = num(v[COL.reqKg]);
    const rmIndentWtKg = num(v[COL.rmIndentWtKg]);
    const ind = classifyIndent(v[COL.indentNo]);
    const clientRaw = str(v[COL.party]);
    const client = normaliseParty(clientRaw);
    const processDone: Record<string, Qty> = {};
    for (const [k, n, kg] of PROCESS_COLS) {
      const q: Qty = { nos: qty(v[n]), kg: kg === null ? null : qty(v[kg]) };
      if (q.nos !== null || q.kg !== null) processDone[k] = q;
    }
    const jobWork: Record<string, Qty> = {};
    for (const [k, n, kg] of JOBWORK_COLS) {
      const q: Qty = { nos: qty(v[n]), kg: qty(v[kg]) };
      if (q.nos !== null || q.kg !== null) jobWork[k] = q;
    }
    const drawing = str(v[COL.drawingAttachment]) ?? str(v[COL.drawingPrint]);
    const insp = [yesNo(v[COL.inspectionOffer]), yesNo(v[COL.inspectionDone]), yesNo(v[COL.diReceived])];
    if (insp.includes(TBC)) tbc.add('Inspection / DI');

    pos.forEach((po, i) => {
      const multi = pos.length > 1;
      const share = shares ? shares[i] : null;
      const part = (n: number | null) => (n === null ? null : share === null ? null : r3(n * share));
      const project = multi && projects.length === pos.length ? projects[i] : str(v[COL.project]);
      const mcNo = multi && mcs.length === pos.length ? mcs[i] : mcRaw;
      const flags: string[] = [];
      if (tbc.size) flags.push('TBC');
      if (multi && share === null) flags.push('QTY_SPLIT_UNCLEAR');
      if (multi && share !== null) flags.push('QTY_SPLIT_FROM_SETS');
      if (poRefNotPo(po)) flags.push('PO_REF_NOT_PO');
      if (kgmDiffPct !== null && Math.abs(kgmDiffPct) > KGM_IS_TOLERANCE * 100) flags.push('KGM_DIFF_IS');
      if (!mark) flags.push('NO_MARK');
      else if (/YET TO APPROVE|PENDING/i.test(mark)) flags.push('DRAWING_PENDING');

      const baseKey = [planningNo, poKey(po), str(v[COL.bomSlNo]) ?? '', markKey(mark)].join('|');
      const n = keyCount.get(baseKey) ?? 0;
      keyCount.set(baseKey, n + 1);
      if (n > 0) flags.push('REPEAT_KEY');

      const state = deriveState(project, v[COL.delAddress], v[COL.workType]);
      records.push({
        rowKey: n > 0 ? `${baseKey}#${n + 1}` : baseKey,
        sheetRow: row,
        poNumber: po,
        poNumberRaw: poRaw,
        splitIndex: i,
        splitCount: pos.length,
        lot: {
          planningNo,
          poNumber: po,
          planningDate: date(v[COL.planningDate]),
          planningQty: part(num(v[COL.planningQty])),
          uom: str(v[COL.uom]),
          poQty: part(num(v[COL.poQty])),
          mcNo,
          mcDate: date(v[COL.mcDate]),
          mcQty: part(num(v[COL.mcQty])),
          requireDate: date(v[COL.requireDate]),
          client,
          project,
          state,
          splitUnclear: multi && share === null,
        },
        poDate: date(v[COL.poDate]),
        partyItemCode: str(v[COL.partyItemCode]),
        partyItem: str(v[COL.partyItem]),
        tallyOrderNo: str(v[COL.tallyOrderNo]),
        tallyItem: str(v[COL.tallyItem]),
        client,
        clientRaw,
        project,
        state,
        workType: str(v[COL.workType]),
        delAddress: str(v[COL.delAddress]),
        giType: str(v[COL.giType]),
        setNo: str(v[COL.setNo]),
        bomSlNo: str(v[COL.bomSlNo]),
        itemDescription: str(v[COL.itemDescription]),
        memberDescription: str(v[COL.memberDescription]),
        markNo: mark,
        rmType: str(v[COL.rmType]),
        section: str(v[COL.section]),
        lengthMm,
        unitWtKg,
        cuttingLengthMm: num(v[COL.cuttingLengthMm]),
        prodUnitWtKg: num(v[COL.prodUnitWtKg]),
        rmIndentWtKg: part(rmIndentWtKg),
        qtyPerSet: num(v[COL.qtyPerSet]),
        setsRequired: multi ? shareSets[i] : setsTotal,
        reqNos: part(reqNos),
        reqKg: part(reqKg),
        combinedReqNos: multi ? reqNos : null,
        combinedReqKg: multi ? reqKg : null,
        route: parseRoute(v[COL.involveProcess]),
        routeRaw: str(v[COL.involveProcess]),
        finalSfgStage: str(v[COL.finalSfgStage]),
        finalFgStage: str(v[COL.finalFgStage]),
        anlParty: str(v[COL.anlParty]),
        giParty: str(v[COL.giParty]),
        indentKind: ind.kind,
        indentNo: ind.indentNo,
        indentNote: ind.note,
        rmOrderLengthMm: num(v[COL.rmOrderLengthMm]),
        rmKgPerM,
        // RM ordered / received qty belong to the whole row: kept on the first PO of a split.
        rmOrderQty: i === 0 ? num(v[COL.rmOrderQty]) : null,
        rmReceivedLength: num(v[COL.rmReceivedLength]),
        rmReceivedQty: i === 0 ? num(v[COL.rmReceivedQty]) : null,
        rmKgPerMIs,
        kgmDiffPct,
        jobAllocatedDate: date(v[COL.jobAllocatedDate]),
        jobAllocatedTo: str(v[COL.jobAllocatedTo]),
        jobTargetDate: date(v[COL.jobTargetDate]),
        jobActualReturnDate: date(v[COL.jobActualReturnDate]),
        processDone,
        jobWork,
        inspectionOffer: insp[0],
        inspectionDone: insp[1],
        diReceived: insp[2],
        drawingUrl: drawing && /^https?:\/\//i.test(drawing) ? drawing : null,
        actualFinishWtKg: num(v[COL.actualFinishWt]),
        estFinishWtKg: num(v[COL.estFinishWt]),
        flags,
        tbcFields: [...tbc],
        raw,
      });
    });
  }
  return { sheetRows: rows.length, blankRows, records, rejected, multiPoRows };
}

/** Flag labels for the screen and the reconciliation. */
export const FLAG_LABELS: Record<string, string> = {
  TBC: 'To be confirmed',
  QTY_SPLIT_UNCLEAR: 'Qty split unclear',
  QTY_SPLIT_FROM_SETS: 'Qty split from sets in the delivery address',
  KGM_DIFF_IS: 'kg/m differs from IS',
  PO_REF_NOT_PO: 'PO ref is not a PO no',
  NO_MARK: 'No mark no',
  DRAWING_PENDING: 'Drawing yet to approve',
  REPEAT_KEY: 'Same planning + PO + sl no + mark repeated',
  NO_APP_ORDER: 'PO not in the app',
  MERGED_APP_BOM: 'Merged into the app BOM (PO + mark)',
  MARK_NOT_IN_APP_BOM: 'Mark not in the app BOM',
  DRAFT_BOM: 'In the draft BOM made from the register',
};

/** Section text with the RM type in front when the sheet gives only the size ("FLAT" + "65X6"). */
export const sectionText = (rmType: string | null, section: string | null) =>
  section && /^\d/.test(section) && rmType && /^(FLAT|ANGLE|CHANNEL|BEAM|PLATE|SQ|MS ROUND|ROUND)/i.test(rmType) ? `${rmType} ${section}` : section;

export interface DraftPiece {
  rowNo: number;
  markNo: string | null;
  description: string | null;
  section: string | null;
  lengthMm: number | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
  kgPerM: number | null;
  unitWtKg: number | null;
  totalWtKg: number | null;
  /** Register rows in this piece (to link them back). */
  rowKeys: string[];
  /** Some rows had an unclear multi-PO split: their qty is not in the totals. */
  splitUnclear: boolean;
  planningNos: string[];
}

export type PieceSource = Pick<
  RegisterRecord,
  'rowKey' | 'markNo' | 'memberDescription' | 'itemDescription' | 'rmType' | 'section' | 'lengthMm' | 'qtyPerSet' | 'setsRequired' | 'reqNos' | 'reqKg' | 'rmKgPerM' | 'unitWtKg' | 'flags'
> & { planningNo: string };

/**
 * One draft BOM piece per mark (+ section + length) of an order with no BOM in the app: the planning
 * lots of the mark are added up. Rows whose multi-PO split is unclear add no qty (flagged instead).
 */
export function draftPieces(lines: PieceSource[]): DraftPiece[] {
  const groups = new Map<string, PieceSource[]>();
  for (const l of lines) {
    const k = [markKey(l.markNo) || `#${l.rowKey}`, (l.section ?? '').toUpperCase(), l.lengthMm ?? ''].join('|');
    if (!groups.has(k)) groups.set(k, []);
    groups.get(k)!.push(l);
  }
  const sum = (xs: (number | null)[]) => (xs.some((x) => x === null) ? null : r3(xs.reduce<number>((a, b) => a + (b as number), 0)));
  let rowNo = 0;
  return [...groups.values()].map((g) => {
    const f = g[0];
    const counted = g.filter((l) => !l.flags.includes('QTY_SPLIT_UNCLEAR'));
    return {
      rowNo: ++rowNo,
      markNo: f.markNo,
      description: f.memberDescription ?? f.itemDescription,
      section: sectionText(f.rmType, f.section),
      lengthMm: f.lengthMm === null ? null : Math.round(f.lengthMm),
      qtyPerSet: f.qtyPerSet,
      sets: counted.length ? sum(counted.map((l) => l.setsRequired)) : null,
      totalQty: counted.length ? sum(counted.map((l) => l.reqNos)) : null,
      kgPerM: f.rmKgPerM,
      unitWtKg: f.unitWtKg,
      totalWtKg: counted.length ? sum(counted.map((l) => l.reqKg)) : null,
      rowKeys: g.map((l) => l.rowKey),
      splitUnclear: counted.length < g.length,
      planningNos: [...new Set(g.map((l) => l.planningNo))],
    };
  });
}
