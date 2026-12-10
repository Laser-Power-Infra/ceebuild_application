// BOM update for orders whose RM is ordered / in stock (Puja 10-12-2026, Maintenance job BOM_UPDATE_1012). Pure rules:
//  - qty not set: Qty/set given but Sets AND Total qty blank (the BOM "Qty is blank" flag misses these – UPCL
//    NC26Y-00008 TOP-CHNL-11KV / BELTING-ANGLE / BRACING-ANGLE);
//  - sets fill, by rule only (never a guessed quantity):
//      1. UPLOAD_SETS – every other line of the same BOM upload that states its sets (Sets, or Total qty ÷ Qty/set)
//         states the same whole number;
//      2. ORDER_SETS  – else the order's set quantity, only when the order has exactly ONE PO line in set / no.
//         (whole qty > 0) that the BOM covers: no PO line in kg / MT (the BOM could be for that line) and no other
//         line of the upload states a different set count;
//      else the line stays "not set" and is listed for Satya;
//  - marks on cutting jobs / indents that are not in the latest BOM;
//  - newer BOM sources not loaded (order documents of kind BOM, mail threads whose subject names a BOM);
//  - Satya's task text (one per order) and the merge into an open task.
// The job: src/modules/maintenance/server/jobBomUpdate1012.ts. Tests: tests/bomUpdate1012.test.ts.
import { normUnit } from '@/lib/costing/unitAlias';

export const BOM_UPDATE_JOB = 'BOM_UPDATE_1012';
/** First words of every task text the job writes (an open task re-written by a later run keeps only its older note). */
export const BOM_UPDATE_TASK_TAG = 'BOM update 10-12-2026';
const EARLIER = '\n\nEarlier note: ';

const EPS = 1e-6;
const r3 = (n: number) => Math.round(n * 1000) / 1000;
const isWhole = (n: number) => Math.abs(n - Math.round(n)) < EPS;
const fmt = (n: number) => String(r3(n));

export interface UpdPiece {
  id: number;
  markNo: string | null;
  qtyPerSet: number | null;
  sets: number | null;
  totalQty: number | null;
}

/** Qty/set given, Sets and Total qty blank: the line has no quantity. */
export const qtyNotSet = (p: Pick<UpdPiece, 'qtyPerSet' | 'sets' | 'totalQty'>) => p.qtyPerSet !== null && p.sets === null && p.totalQty === null;

/** The set count a line states: Sets, else Total qty ÷ Qty/set; null = none. */
export function lineSets(p: Pick<UpdPiece, 'qtyPerSet' | 'sets' | 'totalQty'>): number | null {
  if (p.sets !== null) return p.sets;
  if (p.totalQty !== null && p.qtyPerSet !== null && p.qtyPerSet > 0) return p.totalQty / p.qtyPerSet;
  return null;
}

export type FillRule = 'UPLOAD_SETS' | 'ORDER_SETS';
export const FILL_RULE_LABEL: Record<FillRule, string> = {
  UPLOAD_SETS: 'Sets of the other lines of this BOM (all the same)',
  ORDER_SETS: "Order's set quantity (only PO line in set / no.)",
};

export interface PoLineIn {
  lineNo: number | null;
  description: string | null;
  unit: string | null;
  qty: number | null;
}

export interface SetsFill {
  pieceId: number;
  markNo: string | null;
  qtyPerSet: number;
  sets: number;
  totalQty: number;
  rule: FillRule;
  basis: string;
}

export interface SetsUnfilled {
  pieceId: number;
  markNo: string | null;
  reason: string;
}

/** Rule 1 over the lines other than the not-set ones: one whole set count > 0, else why not. */
export function uploadSets(pieces: UpdPiece[]): { sets: number | null; lines: number; why: string } {
  const vals = pieces.filter((p) => !qtyNotSet(p)).map(lineSets).filter((v): v is number => v !== null);
  if (!vals.length) return { sets: null, lines: 0, why: 'no other line of this BOM states its sets' };
  const distinct = [...new Set(vals.map(r3))].sort((a, b) => a - b);
  if (distinct.length > 1) return { sets: null, lines: vals.length, why: `the other lines carry different sets (${distinct.slice(0, 6).map(fmt).join(', ')}${distinct.length > 6 ? ' …' : ''})` };
  const v = distinct[0];
  if (!(v > 0) || !isWhole(v)) return { sets: null, lines: vals.length, why: `the other lines carry ${fmt(v)} sets – not a whole number` };
  return { sets: Math.round(v), lines: vals.length, why: `all ${vals.length} other line(s) of this BOM carry ${Math.round(v)} sets` };
}

/** Rule 2: the order's only PO line in set / no., covered by the BOM; else why not. */
export function orderSets(poLines: PoLineIn[], pieces: UpdPiece[]): { sets: number | null; why: string } {
  const setLines = poLines.filter((l) => ['SET', 'NOS'].includes(normUnit(l.unit) ?? ''));
  const weightLines = poLines.filter((l) => ['KG', 'MT'].includes(normUnit(l.unit) ?? ''));
  if (!setLines.length) return { sets: null, why: 'the order has no PO line in set / no.' };
  if (setLines.length > 1) return { sets: null, why: `the order has ${setLines.length} PO lines in set / no. – which one the BOM covers is not known` };
  if (weightLines.length) return { sets: null, why: 'the order also has a PO line in kg / MT – the BOM may be for that line' };
  const l = setLines[0];
  const q = l.qty;
  if (q === null || !(q > 0) || !isWhole(q)) return { sets: null, why: `the PO line in set / no. has qty ${q === null ? 'blank' : fmt(q)} – not a whole number` };
  const other = [...new Set(pieces.filter((p) => !qtyNotSet(p)).map(lineSets).filter((v): v is number => v !== null).map(r3))].filter((v) => Math.abs(v - q) > EPS);
  if (other.length) return { sets: null, why: `other lines of this BOM carry ${other.slice(0, 6).map(fmt).join(', ')} sets, not the PO qty ${fmt(q)} – the BOM does not cover the PO line as one set count` };
  return { sets: Math.round(q), why: `order's only PO line in set / no.: ${l.lineNo !== null ? `line ${l.lineNo} ` : ''}"${String(l.description ?? '').slice(0, 60)}" ${fmt(q)} ${normUnit(l.unit) === 'SET' ? 'set(s)' : 'no(s).'}` };
}

/**
 * Sets for every not-set line of one BOM upload (rule 1, else rule 2, else unfilled with the reason). locked = lines
 * that may not be changed (BOM marked correct, part drawing validated …) with their reason: listed, never filled.
 */
export function planSetsFills(pieces: UpdPiece[], poLines: PoLineIn[], locked: Map<number, string> = new Map()): { fills: SetsFill[]; unfilled: SetsUnfilled[] } {
  const todo = pieces.filter(qtyNotSet);
  const fills: SetsFill[] = [];
  const unfilled: SetsUnfilled[] = [];
  if (!todo.length) return { fills, unfilled };
  const u = uploadSets(pieces);
  const o = u.sets === null ? orderSets(poLines, pieces) : null;
  for (const p of todo) {
    const lock = locked.get(p.id);
    if (lock) {
      unfilled.push({ pieceId: p.id, markNo: p.markNo, reason: lock });
      continue;
    }
    if (!(p.qtyPerSet! > 0)) {
      unfilled.push({ pieceId: p.id, markNo: p.markNo, reason: `Qty/set ${fmt(p.qtyPerSet!)} – enter the quantity` });
      continue;
    }
    const rule: FillRule | null = u.sets !== null ? 'UPLOAD_SETS' : o && o.sets !== null ? 'ORDER_SETS' : null;
    if (!rule) {
      unfilled.push({ pieceId: p.id, markNo: p.markNo, reason: `Not filled: ${u.why}; ${o?.why ?? ''}` });
      continue;
    }
    const sets = rule === 'UPLOAD_SETS' ? u.sets! : o!.sets!;
    fills.push({ pieceId: p.id, markNo: p.markNo, qtyPerSet: p.qtyPerSet!, sets, totalQty: r3(p.qtyPerSet! * sets), rule, basis: rule === 'UPLOAD_SETS' ? u.why : o!.why });
  }
  return { fills, unfilled };
}

/** Total weight after a fill (same formula as a BOM cell edit): unit wt × qty, else kg/m × length × qty; sale item = 0. */
export function filledTotalWtKg(p: { unitWtKg: number | null; kgPerM: number | null; lengthMm: number | null; saleItem: boolean }, totalQty: number): number | null {
  if (p.saleItem) return 0;
  if (p.unitWtKg !== null) return r3(p.unitWtKg * totalQty);
  if (p.kgPerM !== null && p.lengthMm !== null) return r3((p.kgPerM * p.lengthMm * totalQty) / 1000);
  return null;
}

// ------------------------------------------------------------------ marks on jobs / indents not in the BOM

export const markKey = (m: string | null | undefined) => String(m ?? '').replace(/\s+/g, ' ').trim().toUpperCase();

export interface UsedMark {
  mark: string | null;
  /** "cutting job J-9-10", "indent IND-5-1" */
  where: string;
}

/**
 * Marks used on cutting jobs / indents that the latest BOM does not have. An indent "for mark" text with several marks
 * ("A1, A2"; "B1/B2") is split; a part is missing only when neither it nor all of its "/" pieces are BOM marks.
 */
export function marksMissingFromBom(bomMarks: (string | null)[], used: UsedMark[]): { mark: string; where: string[] }[] {
  const bom = new Set(bomMarks.map(markKey).filter(Boolean));
  const out = new Map<string, Set<string>>();
  for (const u of used) {
    const whole = markKey(u.mark);
    if (!whole || bom.has(whole)) continue;
    for (const part of whole.split(/\s*[,;&]\s*/).map(markKey).filter(Boolean)) {
      if (bom.has(part)) continue;
      const sub = part.split('/').map(markKey).filter(Boolean);
      if (sub.length > 1 && sub.every((s) => bom.has(s))) continue;
      (out.get(part) ?? out.set(part, new Set()).get(part)!).add(u.where);
    }
  }
  return [...out].map(([mark, w]) => ({ mark, where: [...w].sort() })).sort((a, b) => a.mark.localeCompare(b.mark));
}

// ------------------------------------------------------------------ newer BOM sources

export interface BomDocIn {
  fileName: string;
  createdAt: Date;
  source: string | null;
}
export interface MailThreadIn {
  subject: string | null;
  lastDate: Date | null;
}
export interface NewerSource {
  kind: 'Order document' | 'Mail thread';
  name: string;
  date: Date | null;
  note: string;
}

const BOM_WORDS = /\bBOM\b|bill\s+of\s+material/i;
const fileKey = (s: string) => s.trim().toLowerCase();

/**
 * BOM files on the order (documents of kind BOM) newer than the latest BOM upload and not loaded under the same file
 * name, and mail threads whose subject names a BOM with a mail after the latest upload (the app does not record mail
 * attachments – the thread is to be opened). latest = null: every such source counts.
 */
export function newerBomSources(latest: { createdAt: Date; fileNames: string[] } | null, docs: BomDocIn[], threads: MailThreadIn[]): NewerSource[] {
  const loaded = new Set((latest?.fileNames ?? []).map(fileKey));
  const after = (d: Date | null) => !!d && (!latest || d.getTime() > latest.createdAt.getTime());
  const out: NewerSource[] = [];
  for (const d of docs) {
    if (!after(d.createdAt) || loaded.has(fileKey(d.fileName))) continue;
    out.push({ kind: 'Order document', name: d.fileName, date: d.createdAt, note: `BOM file on the order (${d.source === 'MAILBOX' ? 'from the mailbox' : 'uploaded'}) after the latest BOM – load it on the BOM tab` });
  }
  for (const t of threads) {
    if (!t.subject || !BOM_WORDS.test(t.subject) || !after(t.lastDate)) continue;
    out.push({ kind: 'Mail thread', name: t.subject, date: t.lastDate, note: 'Mail thread naming a BOM with a mail after the latest BOM – attachments are not recorded in the app; open the thread and load a newer BOM if there is one' });
  }
  return out.sort((a, b) => (b.date?.getTime() ?? 0) - (a.date?.getTime() ?? 0));
}

// ------------------------------------------------------------------ Satya's task

export interface TaskFacts {
  po: string;
  why: string;
  /** Latest BOM: file + status (DRAFT / CORRECT); null = none. */
  bom: { file: string; status: string } | null;
  /** "Draft BOM made from the planning register" when the run made it. */
  draftMade: string | null;
  qtyNotSet: string[];
  filled: string[];
  markLength: string[];
  blankQty: string[];
  kgm: string[];
  fractional: string[];
  section: string[];
  noDrawing: string[];
  missingMarks: string[];
  newerSources: string[];
}

const LIST_MAX = 20;
const list = (xs: string[]) => {
  const u = [...new Set(xs.filter(Boolean))];
  return `${u.slice(0, LIST_MAX).join(', ')}${u.length > LIST_MAX ? ` … +${u.length - LIST_MAX} more` : ''}`;
};

/** Task title / details for Satya; needed = false when the BOM is validated and nothing is left to fix. */
export function bomTaskText(f: TaskFacts): { title: string; details: string; needed: boolean; items: number } {
  const fix: string[] = [];
  const add = (xs: string[], what: string, todo: string) => {
    const u = [...new Set(xs.filter(Boolean))];
    if (u.length) fix.push(`• ${what} – ${u.length}: ${list(u)} – ${todo}`);
  };
  add(f.qtyNotSet, 'Quantity not set (Qty/set given, Sets and Total qty blank)', 'enter the Sets or the Total qty');
  add(f.filled, 'Sets filled by rule – check', 'correct them if the BOM says otherwise');
  add(f.blankQty, 'Qty blank', 'enter the quantity');
  add(f.markLength, 'Same mark with different lengths', 'correct the mark or the length');
  add(f.kgm, 'kg/m off the standard', 'correct the section or the weight');
  add(f.fractional, 'Fractional sets', 'correct the sets / total qty');
  add(f.section, 'Section blank / not in the approved GTP list', 'correct the section (or add it to the section master)');
  add(f.noDrawing, 'No drawing no.', 'tag the drawing no. (Fix line on Approve indent lines)');
  add(f.missingMarks, 'Marks on cutting jobs / indents not in the BOM', 'add them to the BOM or correct the job / indent');
  add(f.newerSources, 'Newer BOM source not loaded', 'check it and load the newer BOM on the BOM tab');
  const draft = !f.bom || f.bom.status !== 'CORRECT';
  const needed = draft || fix.length > 0;
  const head = `${BOM_UPDATE_TASK_TAG} (Puja: RM ordered / in stock – ${f.why}).`;
  const bomLine = f.draftMade
    ? `BOM: ${f.draftMade} – DRAFT, not validated: check every line against the client BOM / drawings.`
    : f.bom
      ? `BOM: ${f.bom.file} – ${f.bom.status === 'CORRECT' ? 'validated' : 'DRAFT, not validated'}.`
      : 'BOM: none on the order and no register / quotation source – upload the client BOM.';
  const end = draft
    ? 'Then press "✓ Correct BOM" (this task closes by itself).'
    : 'The BOM is validated: reopen it to fix these, then press "✓ Correct BOM" again (this task closes by itself).';
  const details = [head, bomLine, fix.length ? `To fix:\n${fix.join('\n')}` : 'Nothing flagged – check and validate.', end].join('\n');
  return { title: `BOM update – ${f.po}: fix and validate`.slice(0, 200), details, needed, items: fix.length };
}

/** Details for an open task the run re-writes: the fresh list, then the task's own earlier note (an older run's list dropped). */
export function mergeTaskDetails(old: string | null | undefined, fresh: string): string {
  const o = String(old ?? '').trim();
  const earlier = o.startsWith(BOM_UPDATE_TASK_TAG) ? (o.includes(EARLIER) ? o.slice(o.indexOf(EARLIER) + EARLIER.length).trim() : '') : o;
  return earlier ? `${fresh}${EARLIER}${earlier}` : fresh;
}
